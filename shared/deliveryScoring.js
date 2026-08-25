/**
 * Canonical delivery scoring.
 *
 * Imported by BOTH the Express server and the React client on purpose. The
 * client needs these curves at 15Hz to drive live readouts; the server needs
 * the identical curves to persist a session's final metrics. If this logic were
 * duplicated the live number and the saved number would eventually disagree,
 * and the one thing a measurement tool cannot do is contradict itself.
 *
 * Everything here is pure, synchronous and dependency-free.
 */

export const clamp = (value, min = 0, max = 100) => Math.min(max, Math.max(min, value));

const finite = (value, fallback = 0) => (Number.isFinite(value) ? value : fallback);

/**
 * Score a value that has an ideal *band* rather than an ideal maximum.
 * Inside [idealMin, idealMax] scores 100; outside it falls off linearly toward
 * `floor` at the hard bounds. Used for pace and pitch variance, where both too
 * little and too much are problems.
 */
export function bandScore(value, { hardMin, idealMin, idealMax, hardMax, floor = 10 }) {
  const v = finite(value, hardMin);
  if (v >= idealMin && v <= idealMax) return 100;
  if (v < idealMin) {
    const t = (v - hardMin) / (idealMin - hardMin);
    return clamp(floor + (100 - floor) * clamp(t, 0, 1));
  }
  const t = (hardMax - v) / (hardMax - idealMax);
  return clamp(floor + (100 - floor) * clamp(t, 0, 1));
}

/** Score a value where lower is strictly better (e.g. filler rate). */
export function inverseScore(value, { best, worst }) {
  const v = finite(value, worst);
  if (v <= best) return 100;
  if (v >= worst) return 0;
  return clamp(100 * (1 - (v - best) / (worst - best)));
}

/* -------------------------------------------------------------------------- */
/* Pace                                                                        */
/* -------------------------------------------------------------------------- */

// Interview-appropriate speech is slower than casual conversation. Below ~110
// reads as hesitant, above ~175 the listener stops retaining detail.
export const PACE_BAND = { idealMin: 130, idealMax: 160, hardMin: 55, hardMax: 235 };

export const scorePacing = (wpm) => bandScore(wpm, { ...PACE_BAND, floor: 12 });

export function paceLabel(wpm) {
  const v = finite(wpm, 0);
  if (v === 0) return 'No speech yet';
  if (v < 100) return 'Too slow';
  if (v < 130) return 'Slightly slow';
  if (v <= 160) return 'On pace';
  if (v <= 185) return 'Slightly fast';
  return 'Too fast';
}

/* -------------------------------------------------------------------------- */
/* Filler words                                                                */
/* -------------------------------------------------------------------------- */

/** Fillers per 100 words — the only fair comparison across answers of different length. */
export function fillerRate(fillerCount, wordCount) {
  const words = finite(wordCount, 0);
  if (words < 10) return 0; // too little signal to judge
  return (finite(fillerCount, 0) / words) * 100;
}

export const scoreFillerControl = (fillerCount, wordCount) =>
  inverseScore(fillerRate(fillerCount, wordCount), { best: 1.2, worst: 9 });

export function fillerLabel(rate) {
  const v = finite(rate, 0);
  if (v <= 1.2) return 'Clean';
  if (v <= 3) return 'Acceptable';
  if (v <= 6) return 'Noticeable';
  return 'Distracting';
}

/* -------------------------------------------------------------------------- */
/* Pitch variance                                                              */
/* -------------------------------------------------------------------------- */

// Measured as the standard deviation of pitch in SEMITONES, not hertz. Pitch is
// perceived logarithmically, so a 20Hz wobble at 100Hz and at 250Hz are very
// different things to a listener — semitones make the number comparable across
// voices, which a raw-hertz variance never is.
export const PITCH_BAND = { hardMin: 0, idealMin: 1.8, idealMax: 5.5, hardMax: 10 };

export const scorePitchVariance = (semitoneStdDev) =>
  bandScore(semitoneStdDev, { ...PITCH_BAND, floor: 15 });

export function pitchLabel(semitoneStdDev) {
  const v = finite(semitoneStdDev, 0);
  if (v < 1.8) return 'Monotone';
  if (v <= 6.5) return 'Dynamic';
  return 'Erratic';
}

/* -------------------------------------------------------------------------- */
/* Structural clarity                                                          */
/* -------------------------------------------------------------------------- */

// Heuristic, and labelled as one in the UI. It rewards the discourse markers of
// a structured answer (context → task → action → outcome) plus a quantified
// result, and penalises answers that are too short to contain an argument or
// built from runaway sentences. It does not attempt to judge truth.
const CUE_PATTERNS = {
  context: /\b(when|while|at the time|the context|the situation|we were|previously|last year|at my last)\b/i,
  task: /\b(my job|my role|i was asked|i had to|the goal|we needed|needed to|responsible for|the problem was)\b/i,
  action: /\b(i (built|wrote|implemented|designed|led|refactored|debugged|migrated|profiled|added|shipped)|so i|first|then|after that|next|my approach)\b/i,
  outcome: /\b(as a result|in the end|which (meant|reduced|improved|cut)|ended up|we shipped|resulting in|the outcome|reduced|improved|increased|dropped)\b/i,
};

const QUANTIFIED = /\b\d+(\.\d+)?\s*(%|percent|ms|milliseconds|seconds|x|times|users|requests|rps|qps|k|kb|mb)\b/i;

export function scoreStructuralClarity(text) {
  const source = String(text || '').trim();
  if (!source) return 0;

  const words = source.split(/\s+/).filter(Boolean);
  const wordCount = words.length;
  if (wordCount < 12) return clamp(wordCount * 2, 0, 24);

  let score = 0;

  // 1. Discourse structure — 60 points, 15 per stage present.
  for (const pattern of Object.values(CUE_PATTERNS)) {
    if (pattern.test(source)) score += 15;
  }

  // 2. A concrete, quantified result — 12 points.
  if (QUANTIFIED.test(source)) score += 12;

  // 3. Enough substance to be an answer — 16 points across a band.
  score += 0.16 * bandScore(wordCount, { hardMin: 12, idealMin: 70, idealMax: 230, hardMax: 420, floor: 0 });

  // 4. Sentence discipline — 12 points. Very long average sentences signal
  //    rambling; very short ones signal clipped, underdeveloped answers.
  const sentences = source.split(/[.!?]+/).map((s) => s.trim()).filter((s) => s.split(/\s+/).length > 1);
  const avgSentence = sentences.length ? wordCount / sentences.length : wordCount;
  score += 0.12 * bandScore(avgSentence, { hardMin: 2, idealMin: 9, idealMax: 24, hardMax: 55, floor: 0 });

  return clamp(Math.round(score));
}

export function clarityLabel(score) {
  const v = finite(score, 0);
  if (v >= 80) return 'Well structured';
  if (v >= 60) return 'Mostly structured';
  if (v >= 35) return 'Loose';
  return 'Unstructured';
}

/* -------------------------------------------------------------------------- */
/* Technical accuracy                                                          */
/* -------------------------------------------------------------------------- */

/**
 * Deterministic technical scoring by expected-signal coverage.
 *
 * Each question carries `expectedSignals` — the concepts a strong answer must
 * touch. We check coverage rather than asking a model to invent a rubric at
 * grading time, which is what makes the offline score stable and explainable.
 * A hosted model, when configured, adjusts this rather than replacing it.
 */
/**
 * Reduce a word to a crude stem so "profiling" matches "I profiled it".
 *
 * Deliberately not a real Porter stemmer: we only need enough tolerance that a
 * candidate isn't marked down for verb tense. Only applied to longer tokens,
 * and never allowed to produce a stem short enough to match by accident.
 */
function stem(token) {
  if (token.length < 5) return token;
  const stripped = token.replace(/(ing|ed|es|ion|ions|ers|er|s)$/, '');
  return stripped.length >= 4 ? stripped : token;
}

export function scoreTechnicalCoverage(text, expectedSignals = []) {
  const source = String(text || '').toLowerCase();
  const signals = (expectedSignals || []).filter(Boolean);

  if (!source.trim()) return { score: 0, covered: [], missed: signals };
  if (!signals.length) {
    // No rubric available: fall back to a substance proxy so the axis isn't 0.
    const words = source.split(/\s+/).filter(Boolean).length;
    return { score: clamp(Math.round(bandScore(words, { hardMin: 0, idealMin: 80, idealMax: 260, hardMax: 450, floor: 0 }) * 0.6)), covered: [], missed: [] };
  }

  const covered = [];
  const missed = [];

  for (const signal of signals) {
    // A signal matches if any of its significant tokens appear, compared on
    // stems. "read replica" matches "replicas of the primary"; "profiling"
    // matches "profiled". Exact-phrase matching would be punitively literal.
    const tokens = String(signal)
      .toLowerCase()
      .split(/[^a-z0-9+#.]+/)
      .filter((t) => t.length > 2);
    const hit = tokens.length
      ? tokens.some((token) => source.includes(stem(token)))
      : source.includes(String(signal).toLowerCase());
    (hit ? covered : missed).push(signal);
  }

  return {
    score: clamp(Math.round((covered.length / signals.length) * 100)),
    covered,
    missed,
  };
}

/* -------------------------------------------------------------------------- */
/* Aggregation                                                                 */
/* -------------------------------------------------------------------------- */

export const AXIS_KEYS = [
  'technicalAccuracy',
  'pacing',
  'fillerControl',
  'architecturalCompleteness',
  'structuralClarity',
];

export const AXIS_LABELS = {
  technicalAccuracy: 'Technical Accuracy',
  pacing: 'Pacing & WPM',
  fillerControl: 'Filler Word Control',
  architecturalCompleteness: 'Architectural Completeness',
  structuralClarity: 'Structural Clarity',
};

// Content outweighs delivery, but delivery is a third of the score — which is
// the whole argument this product makes.
export const AXIS_WEIGHTS = {
  technicalAccuracy: 0.3,
  pacing: 0.15,
  fillerControl: 0.15,
  architecturalCompleteness: 0.2,
  structuralClarity: 0.2,
};

/**
 * Build the five radar axes from raw measurements.
 *
 * Axes with insufficient data are `null`, not zero, and are excluded from the
 * weighted total. This matters more than it looks: a behavioural round has no
 * canvas, and a session where the candidate hasn't spoken yet has no pace. If
 * those scored zero, the radar would show "terrible" where it should show
 * "not measured", which is the difference between a useful instrument and a
 * misleading one.
 */
export function deriveAxes({
  wpm = 0,
  fillerCount = 0,
  wordCount = 0,
  pitchVariance = 0,
  transcriptText = '',
  expectedSignals = [],
  architecturalScore = null,
  technicalScore = null,
}) {
  const coverage = scoreTechnicalCoverage(transcriptText, expectedSignals);

  // Below ~10 words there is not enough speech to judge pace or filler rate.
  const hasSpeechSample = finite(wordCount, 0) >= 10;
  const hasPace = hasSpeechSample && finite(wpm, 0) > 0;

  const axes = {
    technicalAccuracy: technicalScore == null ? coverage.score : clamp(Math.round(technicalScore)),
    pacing: hasPace ? Math.round(scorePacing(wpm)) : null,
    fillerControl: hasSpeechSample ? Math.round(scoreFillerControl(fillerCount, wordCount)) : null,
    architecturalCompleteness: architecturalScore == null ? null : clamp(Math.round(architecturalScore)),
    structuralClarity: transcriptText ? scoreStructuralClarity(transcriptText) : null,
  };

  const active = AXIS_KEYS.filter((key) => axes[key] != null);
  const weightTotal = active.reduce((sum, key) => sum + AXIS_WEIGHTS[key], 0) || 1;
  const overall = active.length
    ? Math.round(active.reduce((sum, key) => sum + axes[key] * AXIS_WEIGHTS[key], 0) / weightTotal)
    : 0;

  // Pitch variance is reported and coached on, but folded into pacing rather
  // than given its own axis, because the brief fixes the radar at five axes.
  return {
    axes,
    overall: clamp(overall),
    measuredAxes: active,
    pitchVarianceScore: hasSpeechSample ? Math.round(scorePitchVariance(pitchVariance)) : null,
    coverage,
  };
}

export function verdict(score) {
  const v = finite(score, 0);
  if (v >= 85) return 'Strong hire signal';
  if (v >= 70) return 'Solid, with gaps';
  if (v >= 55) return 'Borderline';
  if (v >= 35) return 'Needs work';
  return 'Not ready yet';
}

/**
 * The one place the traffic-light thresholds are defined.
 *
 * These were previously duplicated in the client's tone helper with a different
 * caution cut-off (50 here, 55 there), which meant the same score could render
 * amber in a live meter and green on the report. Anything that needs to colour a
 * score derives it from here.
 */
export const SCORE_BANDS = { good: 75, caution: 55 };

/** Traffic-light band used consistently by every readout in the UI. */
export function statusOf(score) {
  if (score == null || !Number.isFinite(Number(score))) return 'unknown';
  const v = Number(score);
  if (v >= SCORE_BANDS.good) return 'good';
  if (v >= SCORE_BANDS.caution) return 'caution';
  return 'bad';
}

/* -------------------------------------------------------------------------- */
/* Filler tallies                                                             */
/* -------------------------------------------------------------------------- */

/**
 * Rank a filler-word tally into the one shape the whole app agrees on.
 *
 * This exists because three places independently derived "the top filler
 * words" — the interview room, the live meters, and the server, which assumed a
 * comma-joined string and called `.split(',')` on what was actually an array.
 * That mismatch threw a TypeError on the default report path, so the derivation
 * now lives in the module both the client and the server already import, and
 * the shape is `{ word, count }` rather than pre-formatted text: prose is a
 * rendering decision and belongs at the point of display.
 *
 * Accepts a plain object or a `Map`, because a Mongoose `Map` path deserialises
 * as the latter and a round-tripped session would otherwise rank as empty.
 */
export function rankFillers(tally, limit = 3) {
  if (!tally) return [];
  const entries =
    tally instanceof Map
      ? [...tally.entries()]
      : typeof tally === 'object'
        ? Object.entries(tally)
        : [];

  return entries
    .map(([word, count]) => ({ word: String(word), count: Number(count) }))
    .filter((f) => f.word && Number.isFinite(f.count) && f.count > 0)
    // Ties are broken alphabetically so the same interview always produces the
    // same sentence; object key order is not a stable enough tiebreaker to put
    // in front of a user twice.
    .sort((a, b) => b.count - a.count || a.word.localeCompare(b.word))
    .slice(0, Math.max(0, limit));
}

/**
 * The single worst filler word, or null when there isn't one.
 *
 * Deliberately tolerant of every shape this field has ever had — ranked
 * objects, `"um (6)"` strings, a bare word list, a comma-joined string, or a
 * raw tally. The reader absorbs the variance so no call site has to guard, and
 * an older client talking to a newer server cannot crash the report. Returns
 * null rather than throwing on anything unrecognised, because the caller is the
 * deterministic engine: it is the fallback of last resort and has nothing left
 * to fall back to.
 */
export function topFillerWord(input) {
  if (input == null) return null;

  if (typeof input === 'string') {
    const first = input.split(',')[0]?.trim();
    return first ? stripCount(first) : null;
  }

  if (Array.isArray(input)) {
    for (const item of input) {
      if (!item) continue;
      if (typeof item === 'string') return stripCount(item.trim()) || null;
      if (typeof item === 'object' && typeof item.word === 'string' && item.word) {
        return item.word;
      }
    }
    return null;
  }

  if (input instanceof Map || typeof input === 'object') {
    return rankFillers(input, 1)[0]?.word ?? null;
  }

  return null;
}

/** Turn `"like (9)"` into `"like"`; leaves an already-bare word alone. */
const stripCount = (text) => text.replace(/\s*\(\s*\d+\s*\)\s*$/, '').trim();

/**
 * Render a ranked tally as prose for a prompt or a report line.
 *
 * Interpolating the ranked array directly would produce "[object Object]" — and
 * in the prompt builder's case, ask a language model to explain it.
 */
export function formatFillers(list, limit = 3) {
  const ranked = Array.isArray(list) && list.every((f) => f && typeof f.word === 'string')
    ? list.slice(0, limit)
    : rankFillers(list, limit);
  return ranked.map((f) => `${f.word} (${f.count})`).join(', ');
}

/* -------------------------------------------------------------------------- */
/* Role benchmarks                                                            */
/* -------------------------------------------------------------------------- */

// The target each axis is graded against, before seniority. Pacing and filler
// control sit higher than the content axes because they are habits rather than
// knowledge: an interviewer forgives a shaky answer about consistent hashing
// long before they stop noticing "um" every eight words.
const BENCHMARK_BASE = {
  technicalAccuracy: 75,
  pacing: 80,
  fillerControl: 80,
  architecturalCompleteness: 70,
  structuralClarity: 75,
};

const SENIORITY_DELTA = [
  [/(junior|entry|grad|intern|associate)/i, -8],
  [/(staff|principal|lead|architect)/i, 12],
  [/senior/i, 8],
];

/**
 * Per-axis targets for a role, driving the benchmark polygon on the radar.
 *
 * Every job description needs these: the Mongoose schema defaults them, but the
 * in-memory driver did not and the upload path never sent any, so the polygon
 * only ever appeared for the two seeded roles while the dashboard copy promised
 * it for all of them. Deriving from seniority rather than defaulting to a
 * constant also makes the comparison mean something — a graduate and a staff
 * engineer are not held to the same bar.
 *
 * An unrecognised seniority falls back to mid-level rather than to nothing; a
 * missing benchmark set is worse than an approximate one.
 */
export function benchmarksFor(seniority) {
  const label = String(seniority || 'mid');
  const delta = SENIORITY_DELTA.find(([re]) => re.test(label))?.[1] ?? 0;
  return Object.fromEntries(
    AXIS_KEYS.map((key) => [key, clamp(BENCHMARK_BASE[key] + delta, 50, 95)]),
  );
}

/* -------------------------------------------------------------------------- */
/* Practice drills                                                            */
/* -------------------------------------------------------------------------- */

// One rehearsable exercise per axis. Each is a thing to *do* between now and the
// real interview, which is what separates a drill from the advice already in the
// improvements list.
const DRILLS = {
  technicalAccuracy:
    'Pick the three concepts named most often in the job description and explain each out loud in ninety seconds, from memory. Say what the mechanism actually does, not which tool implements it.',
  pacing:
    'Read a paragraph of technical writing aloud while watching the live meter, and hold 140 wpm for a full minute. The habit to build is pausing at clause boundaries instead of accelerating.',
  fillerControl:
    'Record a two-minute answer, then replay it and mark every hesitation sound. Run it again and let a full silent second sit where each one was — silence reads as thinking, not as a gap.',
  architecturalCompleteness:
    'Redraw yesterday\'s design from memory on a blank canvas, then check it against the grader\'s findings. The components you forget twice are the ones to over-learn.',
  structuralClarity:
    'Rehearse two stories in situation, action, result order and time them at two minutes each. Land the result out loud every time, because that is the sentence candidates drop under pressure.',
};

/**
 * Concrete exercises for the axes that came in below the good band.
 *
 * Derived from the measured axes rather than asked of a language model, so the
 * report page always has content here and the advice cannot contradict the
 * scores next to it. A `null` axis produces no drill: an unmeasured dimension
 * is an absence, not a weakness, and telling someone to practise the canvas
 * after a behavioural round would be noise.
 */
export function practiceDrills(axes, limit = 3) {
  if (!axes || typeof axes !== 'object') return [];
  return AXIS_KEYS.filter((key) => {
    const value = axes[key];
    return value != null && Number.isFinite(Number(value)) && Number(value) < SCORE_BANDS.good;
  })
    .sort((a, b) => Number(axes[a]) - Number(axes[b]))
    .slice(0, Math.max(0, limit))
    .map((key) => DRILLS[key])
    .filter(Boolean);
}
