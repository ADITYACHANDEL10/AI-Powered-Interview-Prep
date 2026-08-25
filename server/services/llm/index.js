import { config } from '../../config/env.js';
import { mockEngine } from './mockEngine.js';
import { createGeminiProvider } from './geminiProvider.js';
import { createOpenAIProvider } from './openaiProvider.js';

/**
 * Feedback provider factory with automatic failover.
 *
 * Two guarantees, both deliberate:
 *
 *  1. The product never breaks because of the LLM. Every call is wrapped: if the
 *     hosted provider throws — bad key, quota exhausted, malformed JSON, network
 *     down, SDK not installed — the deterministic engine answers instead and the
 *     response is tagged `degraded: true`. A recruiter clicking the live demo in
 *     eight months' time still gets a working interview.
 *
 *  2. Repeated failures trip a circuit breaker, so a dead provider costs one
 *     timeout rather than one timeout per request for the rest of the session.
 */

const BREAKER_THRESHOLD = 3;
const BREAKER_COOLDOWN_MS = 60_000;

const breaker = { failures: 0, openedAt: 0 };

const breakerOpen = () =>
  breaker.failures >= BREAKER_THRESHOLD && Date.now() - breaker.openedAt < BREAKER_COOLDOWN_MS;

function recordFailure() {
  breaker.failures += 1;
  if (breaker.failures >= BREAKER_THRESHOLD) breaker.openedAt = Date.now();
}

function recordSuccess() {
  breaker.failures = 0;
  breaker.openedAt = 0;
}

let primary = null;

function buildPrimary() {
  if (primary !== null) return primary;
  try {
    if (config.llm.provider === 'gemini') primary = createGeminiProvider();
    else if (config.llm.provider === 'openai') primary = createOpenAIProvider();
    else primary = false; // explicitly no hosted provider
  } catch (err) {
    console.warn(`[llm] could not construct ${config.llm.provider}: ${err.message}`);
    primary = false;
  }
  return primary;
}

const METHODS = ['parseJobDescription', 'nextTurn', 'reviewCanvas', 'summariseSession'];

/**
 * Minimum viable shape per method, for the case where even the deterministic
 * engine throws.
 *
 * This should be unreachable — it means a bug in local, dependency-free code —
 * but "unreachable" is what the mock branch was assumed to be before a
 * TypeError in it returned a 500 for the entire default configuration. Each
 * shape carries every field its callers destructure, with scores left null
 * rather than zeroed, so the report renders "not measured" instead of claiming
 * the candidate scored nothing.
 */
const FALLBACKS = {
  parseJobDescription: ({ filename } = {}) => ({
    roleTitle: 'Software Engineer',
    company: '',
    seniority: 'mid',
    sourceFilename: filename || '',
    skills: [],
    responsibilities: [],
    questions: [],
    generatedBy: 'unavailable',
  }),
  nextTurn: () => ({
    text: 'Let\'s keep going — tell me about a technical decision you made recently and what it cost you.',
    kind: 'behavioural',
    isFollowUp: false,
    coveredSignals: [],
    missedSignals: [],
    terminal: false,
  }),
  reviewCanvas: () => ({
    score: null,
    summary: 'The design could not be graded automatically. The diagram itself was saved.',
    findings: [],
    generatedBy: 'unavailable',
  }),
  summariseSession: () => ({
    feedbackSummary:
      'The debrief could not be generated for this session. Your transcript and measured delivery numbers were still saved, so the scores above are real.',
    technicalScore: null,
    strengths: [],
    improvements: [],
    generatedBy: 'unavailable',
  }),
};

/**
 * The public surface. Always resolves — callers never need a try/catch for
 * provider failure, only for their own validation.
 */
export const feedback = Object.fromEntries(
  METHODS.map((method) => [
    method,
    async (input) => {
      const hosted = buildPrimary();

      if (!hosted || breakerOpen()) {
        // The deterministic engine is the last thing standing, so a bug in it
        // must not become a 500 on the user's report. The hosted branch below
        // has always had this guard; this branch did not, and that asymmetry is
        // exactly how a TypeError in the engine took out the whole default
        // configuration. Anything thrown here is a defect worth seeing in the
        // log, so it is reported loudly rather than swallowed.
        try {
          const result = await mockEngine[method](input);
          return {
            ...result,
            degraded: Boolean(hosted),
            engine: 'mock',
            ...(breakerOpen() ? { degradedReason: 'Provider circuit breaker is open.' } : {}),
          };
        } catch (err) {
          console.error(`[llm] deterministic ${method} threw — this is a bug, not a degradation:`, err);
          return {
            ...FALLBACKS[method](input),
            degraded: true,
            engine: 'unavailable',
            degradedReason: `The deterministic engine failed: ${err.message}`,
          };
        }
      }

      try {
        const result = await hosted[method](input);
        recordSuccess();
        return { ...result, degraded: false, engine: hosted.name };
      } catch (err) {
        recordFailure();
        console.warn(`[llm] ${hosted.name}.${method} failed (${err.message}) — using deterministic engine.`);
        const result = await mockEngine[method](input);
        return { ...result, degraded: true, engine: 'mock', degradedReason: err.message };
      }
    },
  ]),
);

/** Reported by /api/health so the client can badge the active engine honestly. */
export function feedbackStatus() {
  const hosted = buildPrimary();
  return {
    requested: config.llm.requested,
    active: !hosted || breakerOpen() ? 'mock' : hosted.name,
    downgradeReason: config.llm.downgradeReason,
    circuitOpen: breakerOpen(),
    consecutiveFailures: breaker.failures,
  };
}
