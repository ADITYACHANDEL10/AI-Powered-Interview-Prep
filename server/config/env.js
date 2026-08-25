import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

const here = path.dirname(fileURLToPath(import.meta.url));

// Resolve .env relative to this file rather than process.cwd(), so the server
// behaves identically whether it's started from the repo root or from server/.
dotenv.config({ path: path.resolve(here, '..', '.env') });

const int = (value, fallback) => {
  const parsed = Number.parseInt(value ?? '', 10);
  return Number.isFinite(parsed) ? parsed : fallback;
};

const requested = (process.env.LLM_PROVIDER || 'mock').trim().toLowerCase();
const geminiKey = (process.env.GEMINI_API_KEY || '').trim();
const openaiKey = (process.env.OPENAI_API_KEY || '').trim();

/**
 * Decide which feedback provider can actually serve traffic.
 *
 * The rule is deliberate: never let a missing key turn into a runtime 500.
 * If the operator asked for a hosted model but didn't supply credentials we
 * downgrade to the deterministic engine and record why, so the boot log can
 * tell them instead of the user discovering it mid-interview.
 */
function resolveProvider() {
  if (requested === 'mock') {
    return { provider: 'mock', reason: 'LLM_PROVIDER=mock — deterministic engine selected explicitly.' };
  }
  if (requested === 'gemini') {
    if (geminiKey) return { provider: 'gemini', reason: null };
    return { provider: 'mock', reason: 'LLM_PROVIDER=gemini but GEMINI_API_KEY is empty.' };
  }
  if (requested === 'openai') {
    if (openaiKey) return { provider: 'openai', reason: null };
    return { provider: 'mock', reason: 'LLM_PROVIDER=openai but OPENAI_API_KEY is empty.' };
  }
  return { provider: 'mock', reason: `Unknown LLM_PROVIDER "${requested}".` };
}

const resolved = resolveProvider();

export const config = {
  port: int(process.env.PORT, 5050),
  clientOrigin: process.env.CLIENT_ORIGIN || 'http://localhost:5173',
  mongoUri: (process.env.MONGO_URI || '').trim(),
  maxUploadBytes: int(process.env.MAX_UPLOAD_MB, 8) * 1024 * 1024,
  llm: {
    requested,
    provider: resolved.provider,
    downgradeReason: resolved.reason,
    gemini: { apiKey: geminiKey, model: process.env.GEMINI_MODEL || 'gemini-2.0-flash' },
    openai: { apiKey: openaiKey, model: process.env.OPENAI_MODEL || 'gpt-4o-mini' },
  },
};

export const isMockFeedback = () => config.llm.provider === 'mock';
