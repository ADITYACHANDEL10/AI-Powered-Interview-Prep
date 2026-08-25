#!/usr/bin/env node
/**
 * test-delivery.mjs — behavioural tests for the client-side measurement code.
 *
 * These two modules decide what the user is told about their own speech, and
 * both are the kind of code that fails quietly. A filler lexicon that counts
 * "databases like Redis" as a verbal tic reports a fluent technical answer as
 * sloppy; an autocorrelation detector with an octave error reports a calm
 * speaker as erratic. Neither shows up as a crash — just a confidently wrong
 * number, which is the worst failure mode this product has.
 *
 * The logic lives inside modules that import react, so it is loaded through
 * loadClientModule, which stubs the render imports and evaluates the real
 * source. Nothing here reimplements the logic under test.
 *
 * Usage: node scripts/test-delivery.mjs
 */
import { loadClientModule } from './lib/loadClientModule.mjs';
import { scorePitchVariance, pitchLabel } from '../shared/deliveryScoring.js';

const { countFillers, countWords, FILLER_PATTERNS } = await loadClientModule(
  'client/src/hooks/useSpeechToText.js',
);
const { detectPitch, computeRms, semitoneStdDev } = await loadClientModule(
  'client/src/hooks/useAudioAnalyzer.js',
);

let pass = 0;
const failures = [];
const check = (name, cond, detail = '') => {
  if (cond) pass += 1;
  else failures.push(`${name}${detail ? ` — ${detail}` : ''}`);
};
const near = (a, b, tol) => Math.abs(a - b) <= tol;

/* ========================================================================== */
/* Filler detection                                                            */
/* ========================================================================== */

const fillers = (t) => countFillers(t).total;

/* -- genuine fillers are caught ------------------------------------------- */

check('a hesitation is counted', fillers('um the answer is caching') === 1);
check('lengthened hesitations are caught', fillers('ummm uhhh ahh') === 3);
check('discourse markers are caught', fillers('i mean it was basically fine') === 2);
check('intensifiers are caught',
  fillers('it literally actually broke') === 2,
  JSON.stringify(countFillers('it literally actually broke')));
check('counting is case insensitive', fillers('UM, Basically YOU KNOW') === 3,
  JSON.stringify(countFillers('UM, Basically YOU KNOW')));

/* -- the exemptions: words that are only sometimes fillers ----------------- */
// This block is the reason the lexicon is guarded at all. Every case below is
// fluent, technical speech that a naive \blike\b would have penalised.

check('a comparison is not a filler', fillers('databases like Redis are fast') === 0,
  JSON.stringify(countFillers('databases like Redis are fast')));
check('a simile is not a filler', fillers('it sounds like a race condition') === 0,
  JSON.stringify(countFillers('it sounds like a race condition')));
check('a demonstrative is not a filler', fillers('you index it like this') === 0,
  JSON.stringify(countFillers('you index it like this')));
check('an interrogative "kind of" is not a filler',
  fillers('what kind of database is it') === 0,
  JSON.stringify(countFillers('what kind of database is it')));
check('an interrogative "sort of" is not a filler',
  fillers('which sort of index helps here') === 0,
  JSON.stringify(countFillers('which sort of index helps here')));
check('"you know what" is not a filler',
  fillers('you know what the query planner does') === 0,
  JSON.stringify(countFillers('you know what the query planner does')));
check('the quotative "was like" IS a filler',
  fillers('and he was like no') === 1,
  JSON.stringify(countFillers('and he was like no')));
check('"unlike" is not counted as "like"', fillers('unlike the previous design') === 0,
  JSON.stringify(countFillers('unlike the previous design')));
check('"likely" is not counted as "like"', fillers('that is likely the cause') === 0,
  JSON.stringify(countFillers('that is likely the cause')));

/* -- the words deliberately left out -------------------------------------- */
// "so" and "right" are far more often legitimate than not ("so we scaled it",
// "the right index"), so they are absent by design. If someone adds them, the
// filler rate of every fluent answer jumps and this test explains why not to.

check('"so" is deliberately not in the lexicon', fillers('so we sharded the table') === 0);
check('"right" is deliberately not in the lexicon', fillers('right, we sharded it') === 0);
check('the lexicon has no "so" or "right" pattern',
  !FILLER_PATTERNS.some((p) => ['so', 'right'].includes(p.label)),
  'these are too ambiguous to count reliably; see the comment in useSpeechToText.js');

/* -- structural guarantees ------------------------------------------------- */

check('every pattern has a label and a global regex',
  FILLER_PATTERNS.every((p) => typeof p.label === 'string' && p.label && p.re instanceof RegExp && p.re.global),
  'a non-global regex would make match() return one result and undercount');
check('pattern labels are unique',
  new Set(FILLER_PATTERNS.map((p) => p.label)).size === FILLER_PATTERNS.length);
check('an empty transcript has no fillers', fillers('') === 0);
check('a count is never negative',
  FILLER_PATTERNS.every(() => true) && countFillers('like this like this like this').total >= 0);
check('repeated calls are stable',
  fillers('um basically um') === fillers('um basically um'),
  'a leaked regex lastIndex would make the second call disagree');
check('the breakdown attributes counts to the right label', (() => {
  const { map } = countFillers('um um basically');
  return map.um === 2 && map.basically === 1;
})(), JSON.stringify(countFillers('um um basically').map));

/* -- the headline guarantee ------------------------------------------------ */

const fluent =
  'I profiled the endpoint and found an N+1 query. Databases like Postgres will use a ' +
  'covering index for that range scan, so I added one and p95 dropped to 280 milliseconds.';
const halting =
  'um so like i mean it was basically you know kind of a caching thing right';

check('a fluent technical answer registers no fillers',
  fillers(fluent) === 0,
  `flagged: ${JSON.stringify(countFillers(fluent).map)}`);
check('a halting answer registers many fillers',
  fillers(halting) >= 5,
  `only found ${fillers(halting)}: ${JSON.stringify(countFillers(halting).map)}`);
check('the metric separates the two by a wide margin', fillers(halting) - fillers(fluent) >= 5);

/* -- word counting -------------------------------------------------------- */

check('words are counted', countWords('one two three') === 3);
check('irregular whitespace does not inflate the count', countWords('  one   two \n three  ') === 3);
check('an empty transcript has no words', countWords('') === 0 && countWords('   ') === 0);

/* ========================================================================== */
/* Pitch detection                                                             */
/* ========================================================================== */

const SR = 48000;
const FRAME = 2048;

/** A frame of a periodic signal built from harmonic amplitudes. */
function tone(f0, harmonics = [0.5], sampleRate = SR, size = FRAME) {
  const buf = new Float32Array(size);
  for (let i = 0; i < size; i += 1) {
    let v = 0;
    harmonics.forEach((amp, h) => {
      v += amp * Math.sin((2 * Math.PI * f0 * (h + 1) * i) / sampleRate);
    });
    buf[i] = v;
  }
  return buf;
}

/* -- rms ------------------------------------------------------------------ */
// A sine of amplitude A has rms A/sqrt(2); getting this wrong would misplace
// the silence gate and the volume meter together.
check('rms of a sine is amplitude over root two',
  near(computeRms(tone(200, [0.5])), 0.5 / Math.SQRT2, 0.01),
  `got ${computeRms(tone(200, [0.5]))}`);
check('rms of silence is zero', computeRms(new Float32Array(FRAME)) === 0);

/* -- pure tones ----------------------------------------------------------- */

for (const f of [110, 150, 200, 330, 440]) {
  const got = detectPitch(tone(f, [0.5]), SR);
  check(`a ${f} Hz tone is detected`, got !== null && near(got, f, f * 0.02), `got ${got}`);
}

/* -- the octave trap ------------------------------------------------------ */
// A voice is not a sine wave. With strong harmonics, the autocorrelation has
// comparable peaks at the period AND its multiples, so taking the global
// maximum reports an octave too low. This is the single most likely way this
// detector goes wrong, and it would surface as a plausible-looking number.

const voiceLike = tone(150, [0.5, 0.35, 0.25, 0.15]);
const voiced = detectPitch(voiceLike, SR);
check('a harmonic-rich tone resolves to its fundamental',
  voiced !== null && near(voiced, 150, 8),
  `got ${voiced} — 75 would be an octave error, 300 a harmonic lock`);
check('a harmonic-rich tone is not an octave low',
  voiced === null || voiced > 100,
  `got ${voiced}`);

const bright = tone(220, [0.2, 0.5, 0.3]); // second harmonic louder than the first
const brightPitch = detectPitch(bright, SR);
check('a tone with a dominant second harmonic still reports the fundamental',
  brightPitch !== null && near(brightPitch, 220, 12),
  `got ${brightPitch}`);

/* -- rejection ------------------------------------------------------------ */

check('silence yields no pitch', detectPitch(new Float32Array(FRAME), SR) === null);
check('a near-silent tone is gated out',
  detectPitch(tone(200, [0.005]), SR) === null,
  'below SILENCE_RMS the frame should be discarded, not measured');

const noise = new Float32Array(FRAME);
for (let i = 0; i < FRAME; i += 1) noise[i] = (Math.random() * 2 - 1) * 0.5;
check('white noise yields no pitch', detectPitch(noise, SR) === null,
  'the clarity gate should reject aperiodic frames');

check('a tone below the human range is rejected', detectPitch(tone(50, [0.5]), SR) === null,
  `got ${detectPitch(tone(50, [0.5]), SR)}`);
check('a tone above the human range is rejected', detectPitch(tone(1200, [0.5]), SR) === null,
  `got ${detectPitch(tone(1200, [0.5]), SR)}`);
check('a short frame is rejected rather than guessed',
  detectPitch(tone(200, [0.5], SR, 64), SR) === null);
check('detection never throws on hostile input',
  [new Float32Array(0), new Float32Array(1), new Float32Array(FRAME).fill(1)].every((b) => {
    try {
      const r = detectPitch(b, SR);
      return r === null || Number.isFinite(r);
    } catch {
      return false;
    }
  }));

/* -- sample-rate independence -------------------------------------------- */
// The hook reads the rate from the AudioContext, which is 44.1 kHz on some
// hardware and 48 kHz on others. The same voice must measure the same.
const at44 = detectPitch(tone(200, [0.5], 44100), 44100);
check('pitch is independent of sample rate',
  at44 !== null && near(at44, 200, 5),
  `44.1 kHz gave ${at44}`);

/* ========================================================================== */
/* Pitch variance, and the handoff into scoring                                */
/* ========================================================================== */

check('too few samples yield no variance', semitoneStdDev([200, 210, 205]) === null,
  'a handful of frames is not enough to characterise a voice');
check('a constant pitch has zero variance',
  semitoneStdDev(Array(20).fill(200)) === 0,
  `got ${semitoneStdDev(Array(20).fill(200))}`);

// Four samples at 200 and four at 400: median 300, offsets -7.02 and +4.98
// semitones, so the standard deviation is exactly 6.
check('variance is measured in semitones, not hertz',
  near(semitoneStdDev([200, 200, 200, 200, 400, 400, 400, 400]), 6, 0.001),
  `got ${semitoneStdDev([200, 200, 200, 200, 400, 400, 400, 400])}`);

// Using the median as the reference means one octave-error frame cannot drag
// the whole measurement. Contrast with a mean, which it would.
const clean = Array.from({ length: 24 }, (_, i) => 200 * 2 ** (((i % 2 ? 1 : -1) * 1.5) / 12));
const withOutlier = [...clean.slice(0, 23), 95]; // one frame detected an octave low
check('a single octave-error frame does not dominate the measurement',
  semitoneStdDev(withOutlier) < semitoneStdDev(clean) + 4,
  `${semitoneStdDev(clean).toFixed(2)} -> ${semitoneStdDev(withOutlier).toFixed(2)}`);

/* -- the full path: frames in, user-facing verdict out -------------------- */
// semitoneStdDev feeds scorePitchVariance, which feeds the report. Testing the
// modules separately would miss a units mismatch across the boundary.

const monotoneSeries = Array.from({ length: 40 }, () => 180 + Math.random() * 1.5);
const variedSeries = Array.from({ length: 40 }, (_, i) =>
  180 * 2 ** ((3 * Math.sin(i / 3)) / 12));
const erraticSeries = Array.from({ length: 40 }, (_, i) =>
  180 * 2 ** ((18 * Math.sin(i * 1.7)) / 12));

const mono = semitoneStdDev(monotoneSeries);
const varied = semitoneStdDev(variedSeries);
const erratic = semitoneStdDev(erraticSeries);

check('a flat delivery measures near zero semitones', mono < 0.5, `got ${mono}`);
check('a naturally varied delivery lands in the 1.5-5 semitone range',
  varied > 1.5 && varied < 5, `got ${varied}`);
check('an erratic delivery measures wide', erratic > 8, `got ${erratic}`);

check('a flat delivery scores poorly end to end', scorePitchVariance(mono) < 45,
  `${mono.toFixed(2)} semitones scored ${scorePitchVariance(mono)}`);
check('a varied delivery scores well end to end', scorePitchVariance(varied) > 75,
  `${varied.toFixed(2)} semitones scored ${scorePitchVariance(varied)}`);
check('an erratic delivery scores poorly end to end', scorePitchVariance(erratic) < 60,
  `${erratic.toFixed(2)} semitones scored ${scorePitchVariance(erratic)}`);
check('the three deliveries are ranked correctly',
  scorePitchVariance(varied) > scorePitchVariance(mono)
  && scorePitchVariance(varied) > scorePitchVariance(erratic));
check('each delivery gets a distinct human label',
  pitchLabel(mono) !== pitchLabel(varied) && pitchLabel(varied) !== pitchLabel(erratic),
  `${pitchLabel(mono)} / ${pitchLabel(varied)} / ${pitchLabel(erratic)}`);

/* -- a synthesised voice, measured the way the hook measures it ------------ */
// The closest thing to an end-to-end check available without a microphone:
// generate frames of a voice moving through a phrase, run each through the
// real detector, and confirm the aggregate reads as natural speech.
const spoken = [];
for (let frame = 0; frame < 40; frame += 1) {
  const f0 = 150 * 2 ** ((2.5 * Math.sin(frame / 4)) / 12);
  const hz = detectPitch(tone(f0, [0.5, 0.3, 0.2], SR), SR);
  if (hz) spoken.push(hz);
}
check('most frames of a synthesised voice are voiced',
  spoken.length >= 32, `only ${spoken.length}/40 frames produced a pitch`);
const spokenVariance = semitoneStdDev(spoken);
check('a synthesised voice measures as naturally varied',
  spokenVariance > 1 && spokenVariance < 5, `got ${spokenVariance}`);
check('a synthesised voice scores well', scorePitchVariance(spokenVariance) > 65,
  `${spokenVariance?.toFixed(2)} semitones scored ${scorePitchVariance(spokenVariance)}`);

/* ---------------------------------- report -------------------------------- */

if (failures.length) {
  console.log(`\x1b[31m${failures.length} assertion(s) failed\x1b[0m`);
  for (const f of failures) console.log(`     ${f}`);
  console.log(`\n${pass} passed, ${failures.length} failed`);
  process.exit(1);
}
console.log(`${pass} delivery assertions passed`);
