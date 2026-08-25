#!/usr/bin/env node
/**
 * test-contract.mjs — assertions that live *between* modules.
 *
 * The other seven checks each verify one module in isolation, and every one of
 * them passed while two real bugs sat in the codebase: the client sent
 * `topFillers` as an array of strings and the server called `.split(',')` on
 * it, and the controller wrote two score fields that the Mongoose schema had no
 * path for and therefore silently dropped. Both are contract violations between
 * modules that are individually correct, which is a class a per-module suite
 * structurally cannot see.
 *
 * So this file only ever asserts across a boundary. Two techniques are used,
 * deliberately kept distinct:
 *
 *   Behavioural, where both sides can be imported in bare node — the shared
 *   scoring module and the deterministic engine have no npm dependencies, so
 *   the real client payload can be pushed through the real server code.
 *
 *   Static, where one side cannot be imported — the Mongoose schema needs
 *   `mongoose` and the client pages are JSX. There the source is parsed and the
 *   two key sets are compared. Less satisfying than executing it, but it is the
 *   check that would have caught the dropped-axes bug, and it costs nothing.
 *
 * Usage: node scripts/test-contract.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { scrub } from './lib/scrub.mjs';
import * as scoring from '../shared/deliveryScoring.js';
import { mockEngine } from '../server/services/llm/mockEngine.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

let pass = 0;
const failures = [];
const check = (name, cond, detail = '') => {
  if (cond) pass += 1;
  else failures.push(`${name}${detail ? ` — ${detail}` : ''}`);
};

/**
 * Pull the top-level keys out of an object literal that starts at `opener`.
 *
 * Brace-depth aware, because both literals being compared contain nested
 * objects (`fillerWordsMap: { type: Map, ... }`) whose inner keys must not be
 * mistaken for outer ones. Comments and strings are blanked first so a `{` in
 * either cannot shift the depth.
 */
function topLevelKeys(source, opener) {
  const clean = scrub(source).scrubbed;
  const start = clean.indexOf(opener);
  if (start === -1) return null;
  let i = clean.indexOf('{', start);
  if (i === -1) return null;

  // Split the literal's interior into top-level segments. Braces, brackets and
  // parens all suppress the split, so `fillerWordsMap: { type: Map, of: Number }`
  // stays one segment and `of` is never mistaken for an outer key.
  const segments = [];
  let current = '';
  let curly = 0;
  let square = 0;
  let round = 0;
  for (; i < clean.length; i += 1) {
    const ch = clean[i];
    if (ch === '{') curly += 1;
    else if (ch === '}') {
      curly -= 1;
      if (curly === 0) break;
    } else if (ch === '[') square += 1;
    else if (ch === ']') square -= 1;
    else if (ch === '(') round += 1;
    else if (ch === ')') round -= 1;

    const atTop = curly === 1 && square === 0 && round === 0;
    if (atTop && ch === ',') {
      segments.push(current);
      current = '';
    } else if (!(curly === 1 && ch === '{')) {
      current += ch;
    }
  }
  segments.push(current);

  // A key is either `name:` or, for a shorthand property, the whole segment.
  // Shorthand matters here: the controller writes `pitchVarianceScore,` with no
  // colon, and treating that as absent would have reported a false mismatch.
  const keys = [];
  for (const raw of segments) {
    const seg = raw.trim();
    if (!seg || seg.startsWith('...')) continue;
    const explicit = seg.match(/^([A-Za-z_$][\w$]*)\s*:/);
    if (explicit) {
      keys.push(explicit[1]);
      continue;
    }
    const shorthand = seg.match(/^([A-Za-z_$][\w$]*)$/);
    if (shorthand) keys.push(shorthand[1]);
  }
  return keys;
}

/* ========================================================================== */
/* 1. The filler tally has one definition                                      */
/* ========================================================================== */

// The bug was three independent derivations of "the top filler words" — one in
// the client page, one in the meters component, one implied by the server's
// string parsing. Any single fix leaves the other two free to drift, so the
// contract itself has to live in the module both sides already import.

const hasRank = typeof scoring.rankFillers === 'function';
const hasWord = typeof scoring.topFillerWord === 'function';
const hasFormat = typeof scoring.formatFillers === 'function';

check('shared scoring exports rankFillers', hasRank,
  'the filler tally contract must live in shared/deliveryScoring.js, which both sides import');
check('shared scoring exports topFillerWord', hasWord);
check('shared scoring exports formatFillers', hasFormat);

if (hasRank) {
  const { rankFillers } = scoring;
  const ranked = rankFillers({ um: 2, like: 7, uh: 4 });
  check('rankFillers returns {word, count} objects, not strings',
    Array.isArray(ranked) && ranked.length === 3 &&
      typeof ranked[0] === 'object' && ranked[0] !== null &&
      typeof ranked[0].word === 'string' && typeof ranked[0].count === 'number',
    `got ${JSON.stringify(ranked)}`);
  check('rankFillers sorts by descending count',
    ranked[0]?.word === 'like' && ranked[0]?.count === 7,
    `leader was ${JSON.stringify(ranked[0])}`);
  check('rankFillers honours the limit',
    rankFillers({ a: 5, b: 4, c: 3, d: 2 }, 2).length === 2);

  // Ties must not depend on object key order, or the report text changes
  // between runs for the same interview.
  const tied = rankFillers({ zebra: 3, apple: 3 });
  const tiedReversed = rankFillers({ apple: 3, zebra: 3 });
  check('rankFillers breaks ties deterministically',
    tied[0]?.word === tiedReversed[0]?.word,
    `${tied[0]?.word} vs ${tiedReversed[0]?.word}`);

  check('rankFillers tolerates a missing tally', rankFillers(undefined).length === 0);
  check('rankFillers tolerates a null tally', rankFillers(null).length === 0);
  check('rankFillers drops zero and negative counts',
    rankFillers({ um: 0, like: -2, uh: 1 }).length === 1);
  check('rankFillers survives non-numeric counts',
    rankFillers({ um: 'lots', uh: 2 }).every((f) => Number.isFinite(f.count)));
  check('rankFillers accepts a Map, which is what Mongoose hands back',
    rankFillers(new Map([['um', 3], ['like', 9]]))[0]?.word === 'like',
    'a Mongoose `Map` path deserialises as a Map, not a plain object');
}

if (hasWord) {
  const { topFillerWord, rankFillers } = scoring;
  // Every shape that has ever been on the wire, plus the shapes a future
  // refactor might plausibly send. The reader is the boundary, so it absorbs
  // the variance instead of the call sites guarding individually.
  check('topFillerWord reads the canonical object list',
    topFillerWord(rankFillers({ um: 2, like: 9 })) === 'like');
  check('topFillerWord reads the legacy "word (count)" strings',
    topFillerWord(['like (9)', 'um (2)']) === 'like',
    'this is the exact array the client used to send');
  check('topFillerWord reads a bare string list',
    topFillerWord(['like', 'um']) === 'like');
  check('topFillerWord reads a comma-joined string',
    topFillerWord('like (9), um (2)') === 'like',
    'this is the shape the old .split(",") call assumed');
  check('topFillerWord reads a raw tally object',
    topFillerWord({ um: 2, like: 9 }) === 'like');
  check('topFillerWord returns null for an empty list',
    topFillerWord([]) === null, 'an empty array is truthy, which is what defeated the old guard');
  check('topFillerWord returns null for nothing at all',
    topFillerWord(undefined) === null && topFillerWord(null) === null);
  check('topFillerWord returns null rather than throwing on a number',
    topFillerWord(42) === null);
}

if (hasFormat) {
  const { formatFillers, rankFillers } = scoring;
  const out = formatFillers(rankFillers({ um: 2, like: 9 }));
  check('formatFillers produces prose, not [object Object]',
    typeof out === 'string' && out.includes('like') && !out.includes('[object'),
    `got ${JSON.stringify(out)}`);
  check('formatFillers is empty for an empty tally', formatFillers([]) === '');
}

/* ========================================================================== */
/* 2. The client payload survives the server                                   */
/* ========================================================================== */

// This is the 500. `finish()` in InterviewRoom builds a metrics object and
// POSTs it; the controller forwards part of it to summariseSession. Below is
// that payload built from the shared helper, with a filler rate above 3 per 100
// words, which is the branch that used to call .split(',') on an array.

const clientPayload = {
  wpm: 148,
  fillerWordCount: 14,
  fillerWordsMap: { um: 6, like: 5, 'you know': 3 },
  pitchVariance: 3.1,
  pitchLabel: 'Dynamic',
  topFillers: hasRank ? scoring.rankFillers({ um: 6, like: 5, 'you know': 3 }) : [],
};

const transcript = [
  { sender: 'ai', text: 'Tell me about a performance problem you fixed.' },
  {
    sender: 'candidate',
    text:
      'So um the checkout page was like slow, and um I profiled it and found an N+1 query, ' +
      'and you know I added an index which took p95 from 900ms down to 280ms.',
  },
];

const wordCount = transcript
  .filter((t) => t.sender === 'candidate')
  .map((t) => t.text)
  .join(' ')
  .split(/\s+/)
  .filter(Boolean).length;

// Mirrors interviewController.completeSession's call exactly.
const engineMetrics = {
  wpm: clientPayload.wpm,
  fillerWordCount: clientPayload.fillerWordCount,
  wordCount,
  pitchLabel: clientPayload.pitchLabel,
  topFillers: clientPayload.topFillers,
  structuralClarityScore: 62,
  technicalScore: 71,
  overallScore: 68,
};

async function summarise(metrics, topologyReview = null) {
  try {
    return {
      ok: true,
      value: await mockEngine.summariseSession({
        roleTitle: 'Frontend Engineer',
        transcript,
        metrics,
        topologyReview,
      }),
    };
  } catch (err) {
    return { ok: false, error: err };
  }
}

const real = await summarise(engineMetrics);
check('a high-filler session does not throw on the default report path',
  real.ok, real.ok ? '' : `${real.error?.constructor?.name}: ${real.error?.message}`);

if (real.ok) {
  const fillerNote = (real.value.improvements || []).find((s) => /filler/i.test(s));
  check('the filler critique is actually produced', Boolean(fillerNote),
    `improvements were ${JSON.stringify(real.value.improvements)}`);
  check('the filler critique names the worst offender',
    Boolean(fillerNote && /"um"/.test(fillerNote)),
    `got ${JSON.stringify(fillerNote)}`);
  check('no summary field leaks [object Object]',
    !JSON.stringify(real.value).includes('[object'),
    'an object was interpolated into prose somewhere');
}

// Whatever shape arrives, a report must come back. This engine is the fallback
// of last resort — if it can throw, there is nothing left to fall back to.
for (const [label, value] of [
  ['a legacy string array', ['like (9)', 'um (2)']],
  ['a comma-joined string', 'like (9), um (2)'],
  ['an empty array', []],
  ['a raw tally object', { um: 6 }],
  ['a Mongoose Map', new Map([['um', 6]])],
  ['undefined', undefined],
  ['null', null],
  ['a number', 42],
  ['nested junk', [{ nope: true }, null]],
]) {
  const r = await summarise({ ...engineMetrics, topFillers: value });
  check(`summariseSession survives topFillers as ${label}`, r.ok,
    r.ok ? '' : `${r.error?.constructor?.name}: ${r.error?.message}`);
}

const noMetrics = await summarise(undefined);
check('summariseSession survives no metrics at all', noMetrics.ok,
  noMetrics.ok ? '' : noMetrics.error?.message);

/* ========================================================================== */
/* 3. No invented numbers in the summary                                       */
/* ========================================================================== */

// The engine used to substitute 55 for a missing technical score, which reads
// as a measurement but is a literal. An unmeasured axis is null everywhere else
// in this codebase and must be null here too.

const unmeasured = await summarise({ ...engineMetrics, technicalScore: null, overallScore: null });
check('an unmeasured technical score stays null instead of becoming a plausible number',
  unmeasured.ok && unmeasured.value.technicalScore === null,
  unmeasured.ok ? `got ${unmeasured.value.technicalScore}` : unmeasured.error?.message);

const designOnly = await summarise(
  { ...engineMetrics, technicalScore: null, overallScore: null },
  { score: 80, findings: [], summary: 'ok' },
);
check('with only a design score, the technical score is the design score',
  designOnly.ok && designOnly.value.technicalScore === 80,
  designOnly.ok ? `got ${designOnly.value.technicalScore}` : designOnly.error?.message);

const blended = await summarise(engineMetrics, { score: 80, findings: [], summary: 'ok' });
check('with both, the technical score blends them 60/40',
  blended.ok && blended.value.technicalScore === Math.round(71 * 0.6 + 80 * 0.4),
  blended.ok ? `got ${blended.value.technicalScore}` : blended.error?.message);

check('no magic 55 is left in the engine',
  !/\?\?\s*55\b/.test(scrub(read('server/services/llm/mockEngine.js')).scrubbed),
  'a hardcoded fallback score reads as a measurement');

/* ========================================================================== */
/* 4. Every metrics field the controller writes has a schema path              */
/* ========================================================================== */

const controllerKeys = topLevelKeys(read('server/controllers/interviewController.js'), 'const metrics = {');
const schemaKeys = topLevelKeys(read('server/models/InterviewSession.js'), 'metrics: {');

check('the controller metrics literal was found', Array.isArray(controllerKeys) && controllerKeys.length > 5,
  `parsed ${JSON.stringify(controllerKeys)}`);
check('the schema metrics path was found', Array.isArray(schemaKeys) && schemaKeys.length > 5,
  `parsed ${JSON.stringify(schemaKeys)}`);

if (controllerKeys && schemaKeys) {
  const dropped = controllerKeys.filter((k) => !schemaKeys.includes(k));
  check('no metrics field is silently dropped by strict mode',
    dropped.length === 0,
    `${dropped.join(', ')} written by the controller with no path in the schema — ` +
      'these survive in memory mode and vanish against a real MongoDB');

  // The inverse is not an error, but a schema path nothing writes is dead
  // weight and usually means a rename went half-finished.
  const unwritten = schemaKeys.filter((k) => !controllerKeys.includes(k));
  check('no metrics schema path is left unwritten',
    unwritten.length === 0,
    `${unwritten.join(', ')} exist in the schema but the controller never writes them`);
}

/* ========================================================================== */
/* 5. Role benchmarks reach every job description                             */
/* ========================================================================== */

const hasBenchmarks = typeof scoring.benchmarksFor === 'function';
check('shared scoring exports benchmarksFor', hasBenchmarks,
  'uploaded job descriptions need benchmarks or the radar polygon never renders');

if (hasBenchmarks) {
  const { benchmarksFor, AXIS_KEYS } = scoring;
  const mid = benchmarksFor('mid');
  check('benchmarksFor covers every scoring axis',
    AXIS_KEYS.every((k) => Number.isFinite(mid[k])),
    `missing ${AXIS_KEYS.filter((k) => !Number.isFinite(mid[k])).join(', ')}`);
  check('benchmark targets are plausible percentages',
    Object.values(mid).every((v) => v >= 50 && v <= 95),
    JSON.stringify(mid));
  check('a senior role is held to a higher technical bar than a junior one',
    benchmarksFor('senior').technicalAccuracy > benchmarksFor('junior').technicalAccuracy,
    `senior ${benchmarksFor('senior').technicalAccuracy} vs junior ${benchmarksFor('junior').technicalAccuracy}`);
  check('an unknown seniority still yields a full benchmark set',
    AXIS_KEYS.every((k) => Number.isFinite(benchmarksFor('staff-emeritus')[k])));
}

const jdController = scrub(read('server/controllers/jobDescriptionController.js')).scrubbed;
check('the upload path attaches benchmarks',
  /benchmarks:/.test(jdController),
  'server/store/index.js seeds none, so an uploaded role gets no benchmark polygon');
check('the upload path reads the typed role title',
  /req\.body\??\.?\s*(\?\.)?roleTitle|body\.roleTitle/.test(jdController),
  'Dashboard.jsx submits roleTitle and company; the controller must not ignore them');
check('the upload path reads the typed company',
  /body\??\.?company|company\s*=/.test(jdController),
  'every uploaded JD otherwise renders as "Unspecified company"');

check('the memory store defaults a benchmarks object',
  /benchmarks:/.test(scrub(read('server/store/index.js')).scrubbed),
  'the Mongoose schema defaults benchmarks but the in-memory driver did not, ' +
    'so behaviour differed between the two backends');

/* ========================================================================== */
/* 6. Single source of truth, enforced statically                              */
/* ========================================================================== */

// These are the only assertions in this file that read source to police style,
// and they earn it: each pins a duplication that has already caused a bug.

const DERIVATION = /Object\.entries\([^)]*[Ff]iller[^)]*\)\s*[\r\n\s]*\.sort/;
for (const rel of [
  'client/src/pages/InterviewRoom.jsx',
  'client/src/components/interview/DeliveryMeters.jsx',
]) {
  check(`${rel} does not re-derive the filler ranking`,
    !DERIVATION.test(scrub(read(rel)).scrubbed),
    'call rankFillers from shared/deliveryScoring.js instead — three copies of this ' +
      'sort is how the client and server disagreed about the field in the first place');
}

check('the prompt builder formats fillers rather than interpolating them raw',
  !/\$\{metrics\.topFillers\}/.test(read('server/services/llm/prompts.js')),
  'an object array interpolated into a prompt becomes "[object Object]" and the ' +
    'model is asked to explain nonsense');

/* ========================================================================== */
/* 7. Client-measured duration reaches the report                              */
/* ========================================================================== */

const room = scrub(read('client/src/pages/InterviewRoom.jsx')).scrubbed;
check('the client no longer hardcodes durationMs as undefined',
  !/durationMs:\s*undefined/.test(room),
  'interviewController reads speakingSeconds, so the client has to measure it');
check('the client sends speakingSeconds',
  /speakingSeconds/.test(room),
  'without it the field is permanently null in every report');

/* ========================================================================== */
/* 8. The report renders only fields something produces                        */
/* ========================================================================== */

const drillsRendered = /summary\.drills/.test(scrub(read('client/src/pages/ReportPage.jsx')).scrubbed);
if (drillsRendered) {
  const produced =
    /drills/.test(scrub(read('server/controllers/interviewController.js')).scrubbed) ||
    /drills/.test(scrub(read('server/services/llm/mockEngine.js')).scrubbed);
  check('the practice-drills panel has a producer', produced,
    'ReportPage renders summary.drills but no engine or controller sets it — ' +
      'either produce it or drop the panel');
}

if (typeof scoring.practiceDrills === 'function') {
  const { practiceDrills } = scoring;
  const weak = practiceDrills({
    technicalAccuracy: 40, architecturalCompleteness: null,
    structuralClarity: 45, pacing: 90, fillerControl: 35,
  });
  check('drills are generated for the weak axes',
    Array.isArray(weak) && weak.length > 0 && weak.every((d) => typeof d === 'string'),
    JSON.stringify(weak));
  check('drills ignore an unmeasured axis',
    !weak.some((d) => /diagram|architect/i.test(d)),
    'a null axis is not a weakness, it is an absence');
  check('a strong axis earns no drill',
    !weak.some((d) => /\bpace\b|wpm/i.test(d)),
    `pacing was 90 but got ${JSON.stringify(weak)}`);
  const strong = practiceDrills({
    technicalAccuracy: 88, architecturalCompleteness: 85,
    structuralClarity: 90, pacing: 88, fillerControl: 92,
  });
  check('a strong session gets no remedial drills', strong.length === 0, JSON.stringify(strong));
  check('drills tolerate a missing axis set', practiceDrills(null).length === 0);
}

/* ---------------------------------- report -------------------------------- */

if (failures.length) {
  console.log(`\x1b[31m${failures.length} assertion(s) failed\x1b[0m`);
  for (const f of failures) console.log(`     ${f}`);
  console.log(`\n${pass} passed, ${failures.length} failed`);
  process.exit(1);
}
console.log(`${pass} contract assertions passed`);
