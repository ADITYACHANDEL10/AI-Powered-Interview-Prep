import { config } from '../../config/env.js';
import {
  jobDescriptionSchema,
  topologyReviewSchema,
  nextTurnSchema,
  sessionSummarySchema,
} from './schemas.js';
import {
  jobDescriptionPrompt,
  topologyReviewPrompt,
  nextTurnPrompt,
  sessionSummaryPrompt,
} from './prompts.js';
import { reviewTopology } from '../topologyRules.js';

/**
 * OpenAI adapter. The `openai` SDK is an OPTIONAL dependency, imported
 * dynamically for the same reason as the Gemini adapter.
 *
 * OpenAI's structured-output mode wants JSON Schema (lowercase types), whereas
 * our schemas are written in Gemini's uppercase dialect, so we transliterate
 * once at call time. One schema source, two providers.
 */

let clientPromise = null;

async function getClient() {
  if (!clientPromise) {
    clientPromise = (async () => {
      const mod = await import('openai');
      const OpenAI = mod.default || mod.OpenAI;
      return new OpenAI({ apiKey: config.llm.openai.apiKey });
    })();

    // See the note in geminiProvider: a rejected promise must not be cached.
    clientPromise.catch(() => {
      clientPromise = null;
    });
  }
  return clientPromise;
}

/** Convert a Gemini-style schema to strict JSON Schema for OpenAI. */
function toJsonSchema(node) {
  if (!node || typeof node !== 'object') return node;
  if (node.type) {
    const type = String(node.type).toLowerCase();
    if (type === 'object') {
      const properties = {};
      for (const [key, value] of Object.entries(node.properties || {})) {
        properties[key] = toJsonSchema(value);
      }
      return {
        type: 'object',
        properties,
        // Strict mode requires every property be listed as required.
        required: Object.keys(properties),
        additionalProperties: false,
        ...(node.description ? { description: node.description } : {}),
      };
    }
    if (type === 'array') {
      return {
        type: 'array',
        items: toJsonSchema(node.items),
        ...(node.description ? { description: node.description } : {}),
      };
    }
    return { type, ...(node.description ? { description: node.description } : {}) };
  }
  return node;
}

async function generateJson(prompt, schema, schemaName) {
  const client = await getClient();
  const completion = await client.chat.completions.create({
    model: config.llm.openai.model,
    temperature: 0.6,
    messages: [{ role: 'user', content: prompt }],
    response_format: {
      type: 'json_schema',
      json_schema: { name: schemaName, strict: true, schema: toJsonSchema(schema) },
    },
  });

  const text = completion.choices?.[0]?.message?.content;
  if (!text) throw new Error('OpenAI returned an empty response.');
  return JSON.parse(text);
}

export function createOpenAIProvider() {
  return {
    name: 'openai',

    async parseJobDescription({ text, filename }) {
      const data = await generateJson(
        jobDescriptionPrompt({ text, filename }),
        jobDescriptionSchema,
        'job_description',
      );
      return {
        ...data,
        sourceFilename: filename || '',
        questions: (data.questions || []).map((q, i) => ({ id: `q-${i + 1}`, ...q })),
        generatedBy: 'openai',
      };
    },

    async nextTurn(input) {
      const data = await generateJson(nextTurnPrompt(input), nextTurnSchema, 'next_turn');
      return { ...data, consumedQuestionId: input.questionQueue?.[0]?.id ?? null, generatedBy: 'openai' };
    },

    async reviewCanvas({ topology, roleTitle }) {
      const ruleReport = reviewTopology(topology);
      const data = await generateJson(
        topologyReviewPrompt({ topology, ruleReport, roleTitle }),
        topologyReviewSchema,
        'topology_review',
      );
      return {
        ...ruleReport,
        verdict: data.verdict || ruleReport.summary,
        missingComponents: [
          ...ruleReport.findings.map((f) => ({
            title: f.title, detail: f.detail, severity: f.severity, fix: f.fix, nodeIds: f.nodeIds || [],
          })),
          ...(data.missingComponents || []),
        ],
        followUpQuestions: data.followUpQuestions || [],
        strengths: data.strengths || ruleReport.strengths,
        reviewedBy: 'openai',
      };
    },

    async summariseSession(input) {
      const data = await generateJson(sessionSummaryPrompt(input), sessionSummarySchema, 'session_summary');
      return { ...data, generatedBy: 'openai' };
    },
  };
}
