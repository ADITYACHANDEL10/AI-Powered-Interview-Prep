import { clsx } from './clsx.js';

/**
 * EmptyState — used wherever a list has nothing in it yet. Always offers the
 * next action rather than just reporting the absence of data.
 */
export function EmptyState({ icon: Icon, title, description, action, className }) {
  return (
    <div
      className={clsx(
        'flex flex-col items-center justify-center gap-3 rounded-panel border border-dashed border-console-600 px-6 py-10 text-center',
        className,
      )}
    >
      {Icon && <Icon size={24} className="text-chalk-faint" aria-hidden="true" />}
      <div className="space-y-1">
        <p className="font-display text-sm font-semibold uppercase tracking-[0.08em] text-chalk-dim">
          {title}
        </p>
        {description && (
          <p className="mx-auto max-w-sm text-sm leading-relaxed text-chalk-faint">
            {description}
          </p>
        )}
      </div>
      {action}
    </div>
  );
}

/**
 * Callout — inline notice. Used for the degraded-engine banner and for
 * unsupported-browser messages, both of which must be honest and visible
 * without hijacking the page.
 */
const CALLOUT_TONES = {
  info: 'border-console-600 bg-console-700/60 text-chalk-dim',
  caution: 'border-caution/40 bg-caution/[0.08] text-caution',
  defect: 'border-defect/40 bg-defect/[0.08] text-defect',
};

export function Callout({ tone = 'info', icon: Icon, title, children, className }) {
  return (
    <div
      className={clsx(
        'flex gap-3 rounded-panel border px-3 py-2.5 text-sm',
        CALLOUT_TONES[tone] || CALLOUT_TONES.info,
        className,
      )}
      role={tone === 'defect' ? 'alert' : 'status'}
    >
      {Icon && <Icon size={16} className="mt-0.5 shrink-0" aria-hidden="true" />}
      <div className="space-y-0.5">
        {title && <p className="font-display font-semibold uppercase tracking-[0.06em]">{title}</p>}
        <div className="leading-relaxed opacity-90">{children}</div>
      </div>
    </div>
  );
}

export default EmptyState;
