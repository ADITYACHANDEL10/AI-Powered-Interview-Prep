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
 * Google Gemini adapter.
 *
 * The @google/genai SDK is an OPTIONAL dependency. It is imported dynamically
 * so the server starts even when it isn't installed — the factory only ever
 * constructs this adapter after confirming both the key and the module exist.
 */

let clientPromise = null;

async function getClient() {
  if (!clientPromise) {
    clientPromise = (async () => {
      const mod = await import('@google/genai');
      const GoogleGenAI = mod.GoogleGenAI || mod.default?.GoogleGenAI || mod.default;
      return new GoogleGenAI({ apiKey: config.llm.gemini.apiKey });
    })();

    // Never cache a rejected promise: a one-off network blip while resolving the
    // SDK would otherwise disable the provider for the whole process lifetime.
    clientPromise.catch(() => {
      clientPromise = null;
    });
  }
  return clientPromise;
}

async function generateJson(prompt, schema) {
  const client = await getClient();
  const response = await client.models.generateContent({
    model: config.llm.gemini.model,
    contents: prompt,
    config: {
      responseMimeType: 'application/json',
      responseSchema: schema,
      temperature: 0.6,
    },
  });

  const text = typeof response.text === 'function' ? response.text() : response.text;
  if (!text) throw new Error('Gemini returned an empty response.');
  return JSON.parse(text);
}

export function createGeminiProvider() {
  return {
    name: 'gemini',

    async parseJobDescription({ text, filename }) {
      const data = await generateJson(jobDescriptionPrompt({ text, filename }), jobDescriptionSchema);
      return {
        ...data,
        sourceFilename: filename || '',
        questions: (data.questions || []).map((q, i) => ({ id: `q-${i + 1}`, ...q })),
        generatedBy: 'gemini',
      };
    },

    async nextTurn(input) {
      const data = await generateJson(nextTurnPrompt(input), nextTurnSchema);
      return { ...data, consumedQuestionId: input.questionQueue?.[0]?.id ?? null, generatedBy: 'gemini' };
    },

    async reviewCanvas({ topology, roleTitle }) {
      // Ground the model with verified graph facts, then let it add judgement.
      const ruleReport = reviewTopology(topology);
      const data = await generateJson(
        topologyReviewPrompt({ topology, ruleReport, roleTitle }),
        topologyReviewSchema,
      );
      return {
        ...ruleReport,
        verdict: data.verdict || ruleReport.summary,
        // Deterministic findings first (verified), then model-only additions.
        missingComponents: [
          ...ruleReport.findings.map((f) => ({
            title: f.title, detail: f.detail, severity: f.severity, fix: f.fix, nodeIds: f.nodeIds || [],
          })),
          ...(data.missingComponents || []),
        ],
        followUpQuestions: data.followUpQuestions || [],
        strengths: data.strengths || ruleReport.strengths,
        reviewedBy: 'gemini',
      };
    },

    async summariseSession(input) {
      const data = await generateJson(sessionSummaryPrompt(input), sessionSummarySchema);
      return { ...data, generatedBy: 'gemini' };
    },
  };
}
