import { statusOf } from '@shared/deliveryScoring.js';
import { clsx } from './clsx.js';

/**
 * StatusPill — small state badge. `tone` maps to the palette's meaning:
 * signal = good/live, caution = borderline, defect = problem, mute = inert.
 */
const TONES = {
  signal: 'border-signal/40 bg-signal/10 text-signal',
  caution: 'border-caution/40 bg-caution/10 text-caution',
  defect: 'border-defect/40 bg-defect/10 text-defect',
  mute: 'border-console-600 bg-console-700 text-chalk-faint',
};

export function StatusPill({ tone = 'mute', live = false, className, children }) {
  return (
    <span
      className={clsx(
        'inline-flex items-center gap-1.5 rounded-panel border px-2 py-1 font-display text-eyebrow uppercase',
        TONES[tone] || TONES.mute,
        className,
      )}
    >
      {live && (
        <span className="relative flex h-1.5 w-1.5" aria-hidden="true">
          <span className="absolute inline-flex h-full w-full animate-pulse-live rounded-full bg-current" />
        </span>
      )}
      {children}
    </span>
  );
}

/**
 * Map a 0-100 score to a palette tone.
 *
 * The thresholds deliberately live in shared/deliveryScoring.js — this only
 * translates the canonical band name into this palette's vocabulary. Hard-coding
 * the numbers again here is how a live meter ends up disagreeing with the
 * report it is supposed to preview.
 */
const BAND_TONES = { good: 'signal', caution: 'caution', bad: 'defect', unknown: 'mute' };

export function toneForScore(score) {
  return BAND_TONES[statusOf(score)] || 'mute';
}

export default StatusPill;
