import crypto from 'node:crypto';
import mongoose from 'mongoose';
import { benchmarksFor } from '../../shared/deliveryScoring.js';
import { JobDescription } from '../models/JobDescription.js';
import { InterviewSession } from '../models/InterviewSession.js';

/**
 * Storage layer with two interchangeable drivers.
 *
 * Both drivers return the same plain-object shape (`id`, no `_id`, no `__v`) so
 * nothing downstream — controllers, sockets, or the React client — can tell
 * which one is active. That is what makes "clone the repo and run it with no
 * MongoDB installed" a supported path rather than a broken one.
 */

/** Mongo-compatible 24-char hex id, so ids look the same across both drivers. */
const newId = () => crypto.randomBytes(12).toString('hex');

function stripMongoInternals(plain) {
  if (!plain || typeof plain !== 'object') return plain;
  const { _id, __v, ...rest } = plain;
  return { id: _id ? String(_id) : rest.id, ...rest };
}

const fromMongo = (doc) =>
  doc ? stripMongoInternals(doc.toObject({ flattenMaps: true, depopulate: true })) : null;

/* -------------------------------------------------------------------------- */
/* Mongo driver                                                                */
/* -------------------------------------------------------------------------- */

function mongoDriver() {
  const validId = (id) => mongoose.isValidObjectId(id);

  return {
    name: 'mongodb',

    jobDescriptions: {
      async create(data) {
        return fromMongo(await JobDescription.create(data));
      },
      async findById(id) {
        if (!validId(id)) return null;
        return fromMongo(await JobDescription.findById(id));
      },
      async list(limit = 25) {
        const docs = await JobDescription.find().sort({ createdAt: -1 }).limit(limit);
        return docs.map(fromMongo);
      },
      async deleteAll() {
        await JobDescription.deleteMany({});
      },
    },

    sessions: {
      async create(data) {
        return fromMongo(await InterviewSession.create(data));
      },
      async findById(id) {
        if (!validId(id)) return null;
        return fromMongo(await InterviewSession.findById(id));
      },
      async update(id, patch) {
        if (!validId(id)) return null;
        return fromMongo(
          await InterviewSession.findByIdAndUpdate(id, { $set: patch }, { new: true }),
        );
      },
      async appendTranscript(id, entry) {
        if (!validId(id)) return null;
        return fromMongo(
          await InterviewSession.findByIdAndUpdate(
            id,
            { $push: { transcriptTimeline: entry } },
            { new: true },
          ),
        );
      },
      async list(limit = 25) {
        const docs = await InterviewSession.find().sort({ createdAt: -1 }).limit(limit);
        return docs.map(fromMongo);
      },
      async deleteAll() {
        await InterviewSession.deleteMany({});
      },
    },
  };
}

/* -------------------------------------------------------------------------- */
/* In-memory driver                                                            */
/* -------------------------------------------------------------------------- */

function memoryCollection(defaults) {
  const rows = new Map();

  // structuredClone on read and write means callers can never accidentally
  // mutate stored state by holding on to a returned reference — the same
  // isolation Mongo gives you for free.
  const snapshot = (row) => (row ? structuredClone(row) : null);

  return {
    async create(data) {
      const id = data.id || newId();
      const row = {
        ...structuredClone(defaults),
        ...structuredClone(data),
        id,
        createdAt: data.createdAt ? new Date(data.createdAt) : new Date(),
      };
      rows.set(id, row);
      return snapshot(row);
    },
    async findById(id) {
      return snapshot(rows.get(String(id)));
    },
    async update(id, patch) {
      const row = rows.get(String(id));
      if (!row) return null;
      for (const [key, value] of Object.entries(structuredClone(patch))) {
        // Support Mongo-style dotted paths ("metrics.architecturalScore") so
        // callers can write one patch object that works against either driver.
        if (key.includes('.')) {
          const path = key.split('.');
          const leaf = path.pop();
          let cursor = row;
          for (const segment of path) {
            if (!cursor[segment] || typeof cursor[segment] !== 'object') cursor[segment] = {};
            cursor = cursor[segment];
          }
          cursor[leaf] = value;
          continue;
        }
        // Deep-merge one level down, matching $set on a nested object.
        if (value && typeof value === 'object' && !Array.isArray(value) && !(value instanceof Date)) {
          row[key] = { ...(row[key] || {}), ...value };
        } else {
          row[key] = value;
        }
      }
      rows.set(row.id, row);
      return snapshot(row);
    },
    async appendTranscript(id, entry) {
      const row = rows.get(String(id));
      if (!row) return null;
      row.transcriptTimeline = [...(row.transcriptTimeline || []), structuredClone(entry)];
      return snapshot(row);
    },
    async list(limit = 25) {
      return [...rows.values()]
        .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt))
        .slice(0, limit)
        .map(snapshot);
    },
    async deleteAll() {
      rows.clear();
    },
  };
}

function memoryDriver() {
  return {
    name: 'in-memory',
    // These defaults mirror the Mongoose schema's. Where the two drift, a
    // feature works against one backend and not the other — which is what
    // happened with `benchmarks`: the schema defaulted it, this driver did not,
    // and the radar's benchmark polygon silently disappeared in the zero-config
    // setup that most people run first.
    jobDescriptions: memoryCollection({
      skills: [],
      responsibilities: [],
      questions: [],
      benchmarks: benchmarksFor('mid'),
    }),
    sessions: memoryCollection({ transcriptTimeline: [], metrics: {} }),
  };
}

/* -------------------------------------------------------------------------- */

let active = null;

export function initStore({ useMongo }) {
  active = useMongo ? mongoDriver() : memoryDriver();
  return active;
}

export function store() {
  if (!active) {
    // Guards against import-order mistakes producing a confusing null deref.
    throw new Error('Storage accessed before initStore() was called.');
  }
  return active;
}

export const storeName = () => (active ? active.name : 'uninitialised');
