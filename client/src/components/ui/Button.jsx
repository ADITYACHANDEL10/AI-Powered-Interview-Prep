import { clsx } from './clsx.js';

/**
 * Button — thin wrapper over the .btn component classes defined in index.css.
 * Kept as a component (rather than raw className) so variants, the busy state,
 * and an optional leading icon live in one place.
 */
export function Button({
  variant = 'ghost',
  type = 'button',
  icon: Icon,
  busy = false,
  disabled = false,
  className,
  children,
  ...rest
}) {
  const variantClass =
    variant === 'primary' ? 'btn-primary' : variant === 'danger' ? 'btn-danger' : 'btn-ghost';

  return (
    <button
      type={type}
      disabled={disabled || busy}
      className={clsx(variantClass, className)}
      aria-busy={busy || undefined}
      {...rest}
    >
      {busy ? (
        <span
          className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-current border-t-transparent"
          aria-hidden="true"
        />
      ) : (
        Icon && <Icon size={16} strokeWidth={2.25} aria-hidden="true" />
      )}
      {children}
    </button>
  );
}

export default Button;
