import { clsx } from './clsx.js';
import { toneForScore } from './StatusPill.jsx';

const BAR_TONES = {
  signal: 'bg-signal',
  caution: 'bg-caution',
  defect: 'bg-defect',
  mute: 'bg-console-500',
};

/**
 * Meter — a horizontal bar with an optional ideal band drawn behind it.
 *
 * Two distinct quantities are in play and conflating them produces a
 * nonsensical display:
 *
 *   value  the 0-100 SCORE. Drives the colour and the accessible value.
 *   fill   where to draw the bar as a percentage of the AXIS. Only supplied
 *          when there is a band, because then the bar has to live in the same
 *          coordinate space as the band to mean anything.
 *
 * Without that split, 145 wpm (a perfect pace, score 100) would draw a bar
 * across the full width and appear to overshoot the ideal band sitting at
 * 42-58%. With it, the bar lands inside the band and the picture reads
 * correctly: this is where you are, that is where you should be.
 */
export function Meter({
  label,
  value,
  fill,
  display,
  hint,
  band,
  tone,
  className,
}) {
  const barPct = Math.max(0, Math.min(100, fill ?? value ?? 0));
  const resolvedTone = tone || toneForScore(value);

  return (
    <div className={clsx('space-y-1.5', className)}>
      <div className="flex items-baseline justify-between gap-3">
        <span className="eyebrow">{label}</span>
        <span
          className={clsx(
            'font-mono text-sm',
            value == null ? 'text-chalk-faint' : 'text-chalk',
          )}
        >
          {display ?? (value == null ? '—' : Math.round(value))}
        </span>
      </div>

      <div
        className="relative h-1.5 overflow-hidden rounded-full bg-console-700"
        role="meter"
        aria-valuenow={value == null ? undefined : Math.round(value)}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-label={label}
      >
        {band && (
          <div
            className="absolute inset-y-0 bg-white/[0.07]"
            style={{ left: `${band[0]}%`, width: `${Math.max(0, band[1] - band[0])}%` }}
            aria-hidden="true"
          />
        )}
        <div
          className={clsx(
            'absolute inset-y-0 left-0 rounded-full transition-[width] duration-300 ease-out',
            BAR_TONES[resolvedTone],
          )}
          style={{ width: `${barPct}%` }}
        />
        {/* With a band present the bar is a position, so mark its tip — the
            edge is the reading, and a soft gradient end would blur it. */}
        {band && value != null && (
          <div
            className="absolute inset-y-0 w-0.5 bg-chalk"
            style={{ left: `calc(${barPct}% - 1px)` }}
            aria-hidden="true"
          />
        )}
      </div>

      {hint && <p className="font-mono text-[0.6875rem] text-chalk-faint">{hint}</p>}
    </div>
  );
}

export default Meter;
