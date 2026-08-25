#!/usr/bin/env node
/**
 * test-scoring.mjs — behavioural tests for shared/deliveryScoring.js.
 *
 * This module is the one piece of logic that both the browser and the server
 * import, and every number the user is shown comes out of it. If it is wrong,
 * the product is confidently wrong — which is worse than being unavailable.
 *
 * The assertions below encode the *intent* stated in the module's own
 * documentation, most importantly that an unmeasured axis is excluded from the
 * overall score rather than counted as zero.
 *
 * Usage: node scripts/test-scoring.mjs
 */
import {
  AXIS_KEYS,
  AXIS_LABELS,
  AXIS_WEIGHTS,
  PACE_BAND,
  PITCH_BAND,
  bandScore,
  clamp,
  deriveAxes,
  fillerRate,
  inverseScore,
  scoreFillerControl,
  scorePacing,
  scorePitchVariance,
  scoreStructuralClarity,
  SCORE_BANDS,
  scoreTechnicalCoverage,
  statusOf,
  verdict,
} from '../shared/deliveryScoring.js';

let pass = 0;
const failures = [];

function check(name, condition, detail = '') {
  if (condition) {
    pass += 1;
  } else {
    failures.push(`${name}${detail ? ` — ${detail}` : ''}`);
  }
}

const near = (a, b, tol = 0.5) => Math.abs(a - b) <= tol;

/* ------------------------------- primitives ------------------------------ */

check('clamp floors', clamp(-20) === 0);
check('clamp ceilings', clamp(180) === 100);
check('clamp passes through', clamp(42) === 42);

check('bandScore peaks inside the ideal band', bandScore(145, PACE_BAND) === 100);
check('bandScore at ideal edges is 100', bandScore(130, PACE_BAND) === 100 && bandScore(160, PACE_BAND) === 100);
check('bandScore decays outside the band', bandScore(200, PACE_BAND) < 100 && bandScore(200, PACE_BAND) > 0);
check('bandScore never returns below its floor', bandScore(10_000, { ...PACE_BAND, floor: 12 }) >= 12);

check('inverseScore is monotonic', inverseScore(0, { best: 0, worst: 10 }) > inverseScore(5, { best: 0, worst: 10 }));

/* --------------------------------- pacing -------------------------------- */

check('conversational pace scores full marks', scorePacing(145) === 100);
check('a rushed answer is penalised', scorePacing(215) < 60, `got ${scorePacing(215)}`);
check('a laboured answer is penalised', scorePacing(70) < 60, `got ${scorePacing(70)}`);
check('rushed and slow are both worse than ideal', scorePacing(215) < scorePacing(145) && scorePacing(70) < scorePacing(145));

/* -------------------------------- fillers -------------------------------- */

check('fillerRate is per-hundred-words', near(fillerRate(5, 100), 5, 0.01), `got ${fillerRate(5, 100)}`);
check('fillerRate guards divide-by-zero', Number.isFinite(fillerRate(3, 0)));
check('a clean answer scores well', scoreFillerControl(1, 200) > 80, `got ${scoreFillerControl(1, 200)}`);
check('a filler-heavy answer scores poorly', scoreFillerControl(25, 200) < 50, `got ${scoreFillerControl(25, 200)}`);

/* --------------------------------- pitch --------------------------------- */

check('monotone delivery is penalised', scorePitchVariance(0.2) < 40, `got ${scorePitchVariance(0.2)}`);
check('natural variation scores well', scorePitchVariance(3.0) > 90, `got ${scorePitchVariance(3.0)}`);
check('erratic delivery is penalised', scorePitchVariance(11) < 40, `got ${scorePitchVariance(11)}`);
check('pitch band edges score full marks', scorePitchVariance(PITCH_BAND.idealMin) === 100 && scorePitchVariance(PITCH_BAND.idealMax) === 100);

/* ------------------------------- clarity --------------------------------- */

const structured =
  'The situation was that our checkout latency regressed after a release. ' +
  'My task was to find the cause and cut p95 back under 400ms. ' +
  'First I bisected the deploys, then I profiled the slow endpoint, and finally I added a covering index. ' +
  'As a result p95 dropped to 280ms and the error rate fell by half.';
const rambling = 'yeah so we just kind of poked at it and it got better eventually i think';

check('structured answers beat rambling ones',
  scoreStructuralClarity(structured) > scoreStructuralClarity(rambling),
  `${scoreStructuralClarity(structured)} vs ${scoreStructuralClarity(rambling)}`);
check('clarity stays within 0-100',
  [structured, rambling, '', 'one'].every((t) => {
    const s = scoreStructuralClarity(t);
    return s >= 0 && s <= 100;
  }));

/* ------------------------------- technical -------------------------------- */

const signals = ['indexing', 'query plan', 'caching', 'connection pool'];
const covered = 'I looked at the query plan first, added an index, and then put a cache in front of it.';
const uncovered = 'I asked a teammate and they sorted it out for me.';

const hitResult = scoreTechnicalCoverage(covered, signals);
const missResult = scoreTechnicalCoverage(uncovered, signals);

check('covering the expected signals scores higher',
  hitResult.score > missResult.score,
  `${hitResult.score} vs ${missResult.score}`);
check('technical coverage stays within 0-100',
  hitResult.score >= 0 && hitResult.score <= 100);
check('coverage reports which signals were hit',
  Array.isArray(hitResult.covered) && hitResult.covered.length > 0,
  `covered=${JSON.stringify(hitResult.covered)}`);
check('coverage reports which signals were missed',
  Array.isArray(missResult.missed) && missResult.missed.length === signals.length,
  `missed=${JSON.stringify(missResult.missed)}`);
check('stem matching is not punitively literal',
  scoreTechnicalCoverage('I profiled the endpoint and added indexing', ['profiling', 'indexing']).score === 100,
  `got ${scoreTechnicalCoverage('I profiled the endpoint and added indexing', ['profiling', 'indexing']).score}`);
check('an empty answer covers nothing',
  scoreTechnicalCoverage('', signals).score === 0);

/* ---------------------------- axes and weighting -------------------------- */

check('every axis key has a label', AXIS_KEYS.every((k) => typeof AXIS_LABELS[k] === 'string'));
check('every axis key has a weight', AXIS_KEYS.every((k) => typeof AXIS_WEIGHTS[k] === 'number'));
check('axis weights sum to 1',
  near(AXIS_KEYS.reduce((sum, k) => sum + AXIS_WEIGHTS[k], 0), 1, 0.001));

// The headline guarantee: a missing axis must not drag the average down.
const baseline = {
  transcriptText: structured,
  expectedSignals: signals,
  wpm: 145,
  fillerCount: 1,
  wordCount: 200,
  pitchVariance: 3.0,
};
const full = deriveAxes({ ...baseline, architecturalScore: 90 });
const withoutDesign = deriveAxes({ ...baseline, architecturalScore: null });

check('an unmeasured axis is null, not zero',
  withoutDesign.axes.architecturalCompleteness === null,
  `got ${withoutDesign.axes.architecturalCompleteness}`);
check('an unmeasured axis is excluded, not counted as zero',
  withoutDesign.overall > 60,
  `overall collapsed to ${withoutDesign.overall}`);
check('overall stays within 0-100',
  full.overall >= 0 && full.overall <= 100 && withoutDesign.overall >= 0 && withoutDesign.overall <= 100);

// A strong design score should pull the overall up relative to a weak one.
const weakDesign = deriveAxes({ ...baseline, architecturalScore: 20 });
check('a weak design score lowers the overall',
  weakDesign.overall < full.overall,
  `${weakDesign.overall} vs ${full.overall}`);

check('deriveAxes tolerates a completely empty session', (() => {
  const empty = deriveAxes({});
  return empty.overall === null || (empty.overall >= 0 && empty.overall <= 100);
})());

/* -------------------------------- verdicts -------------------------------- */

check('verdict returns prose for every band',
  [95, 80, 65, 45, 10].every((s) => typeof verdict(s) === 'string' && verdict(s).length > 0));
check('statusOf returns a known band',
  [95, 80, 65, 45, 10].every((s) => ['good', 'caution', 'bad'].includes(statusOf(s))));
check('statusOf reports unknown for a missing score',
  statusOf(null) === 'unknown' && statusOf(undefined) === 'unknown',
  `got ${statusOf(null)} / ${statusOf(undefined)}`);
check('statusOf honours the shared thresholds',
  statusOf(SCORE_BANDS.good) === 'good'
  && statusOf(SCORE_BANDS.good - 1) === 'caution'
  && statusOf(SCORE_BANDS.caution) === 'caution'
  && statusOf(SCORE_BANDS.caution - 1) === 'bad');
check('a strong score and a weak score read differently', verdict(95) !== verdict(20));

/* ---------------------------------- report -------------------------------- */

if (failures.length) {
  console.log(`\x1b[31m${failures.length} assertion(s) failed\x1b[0m`);
  for (const f of failures) console.log(`     ${f}`);
  console.log(`\n${pass} passed, ${failures.length} failed`);
  process.exit(1);
}
console.log(`${pass} scoring assertions passed`);
