import { Gauge, Waves, MessageSquareDashed } from 'lucide-react';
import {
  PACE_BAND,
  PITCH_BAND,
  fillerLabel,
  fillerRate,
  paceLabel,
  pitchLabel,
  rankFillers,
  scoreFillerControl,
  scorePacing,
  scorePitchVariance,
} from '@shared/deliveryScoring.js';
import { Meter } from '../ui/Meter.jsx';
import { Eyebrow } from '../ui/Panel.jsx';

/**
 * DeliveryMeters — the live readout of how the candidate is speaking.
 *
 * Every score here is produced by shared/deliveryScoring.js, the same module
 * the server uses to build the final report. That is the reason the module
 * exists: if this panel had its own thresholds, the live "you're pacing well"
 * could contradict the report's "your pacing was rushed", and the whole
 * instrument would stop being believable.
 */

/** Convert an absolute band into left/right percentages for the meter overlay. */
function bandToPercent({ hardMin, idealMin, idealMax, hardMax }) {
  const span = hardMax - hardMin;
  if (span <= 0) return null;
  return [((idealMin - hardMin) / span) * 100, ((idealMax - hardMin) / span) * 100];
}

/** Where an absolute reading sits on that same axis, clamped to the ends. */
function valueToPercent(value, { hardMin, hardMax }) {
  if (value == null) return 0;
  const span = hardMax - hardMin;
  if (span <= 0) return 0;
  return Math.max(0, Math.min(100, ((value - hardMin) / span) * 100));
}

const PACE_OVERLAY = bandToPercent(PACE_BAND);
const PITCH_OVERLAY = bandToPercent(PITCH_BAND);

export function DeliveryMeters({
  wpm = 0,
  fillerCount = 0,
  wordCount = 0,
  pitchVariance = null,
  fillerWordsMap = {},
  compact = false,
}) {
  const hasSpeech = wordCount > 0;

  const paceScore = hasSpeech ? scorePacing(wpm) : null;
  const fillerScore = hasSpeech ? scoreFillerControl(fillerCount, wordCount) : null;
  const pitchScore = pitchVariance == null ? null : scorePitchVariance(pitchVariance);

  const rate = hasSpeech ? fillerRate(fillerCount, wordCount) : 0;

  // Top offenders, so the feedback is actionable ("you said 'like' 9 times")
  // rather than an abstract count. Ranked by the shared helper — the server
  // reads the same field through the same module, and when this component
  // derived its own ordering the two sides disagreed about the shape.
  const topFillers = rankFillers(fillerWordsMap);

  return (
    <div className="space-y-4">
      <Meter
        label="Pace"
        value={paceScore}
        fill={hasSpeech ? valueToPercent(wpm, PACE_BAND) : 0}
        display={hasSpeech ? `${Math.round(wpm)} wpm` : '—'}
        hint={hasSpeech ? paceLabel(wpm) : 'waiting for speech'}
        band={PACE_OVERLAY}
      />

      <Meter
        label="Filler control"
        value={fillerScore}
        display={hasSpeech ? `${fillerCount}` : '—'}
        hint={
          hasSpeech
            ? `${rate.toFixed(1)} per 100 words — ${fillerLabel(rate)}`
            : 'waiting for speech'
        }
      />

      <Meter
        label="Pitch variety"
        value={pitchScore}
        fill={pitchVariance == null ? 0 : valueToPercent(pitchVariance, PITCH_BAND)}
        display={pitchVariance == null ? '—' : `${pitchVariance.toFixed(1)} st`}
        hint={
          pitchVariance == null
            ? 'listening for a voice'
            : pitchLabel(pitchVariance).toLowerCase()
        }
        band={PITCH_OVERLAY}
      />

      {!compact && topFillers.length > 0 && (
        <div className="space-y-2 border-t border-console-600 pt-3">
          <Eyebrow>Most used</Eyebrow>
          <ul className="flex flex-wrap gap-1.5">
            {topFillers.map(({ word, count }) => (
              <li
                key={word}
                className="rounded-panel border border-defect/30 bg-defect/[0.08] px-2 py-1 font-mono text-[0.6875rem] text-defect"
              >
                {word} × {count}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

/**
 * StatStrip — the three headline numbers, for the interview room header where
 * there isn't room for full meters.
 */
export function StatStrip({ wpm = 0, fillerCount = 0, pitchVariance = null, wordCount = 0 }) {
  const items = [
    { icon: Gauge, label: 'wpm', value: wordCount > 0 ? Math.round(wpm) : '—' },
    { icon: MessageSquareDashed, label: 'fillers', value: wordCount > 0 ? fillerCount : '—' },
    {
      icon: Waves,
      label: 'pitch',
      value: pitchVariance == null ? '—' : `${pitchVariance.toFixed(1)}`,
    },
  ];

  return (
    <div className="flex items-center gap-4">
      {items.map(({ icon: Icon, label, value }) => (
        <div key={label} className="flex items-center gap-1.5">
          <Icon size={13} className="text-chalk-faint" aria-hidden="true" />
          <span className="font-mono text-sm text-chalk">{value}</span>
          <span className="font-display text-eyebrow uppercase text-chalk-faint">{label}</span>
        </div>
      ))}
    </div>
  );
}

export default DeliveryMeters;
