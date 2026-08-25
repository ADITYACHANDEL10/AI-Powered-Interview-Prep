import { clsx } from './clsx.js';

/**
 * Panel — the base surface for everything. A titled panel gets an eyebrow
 * header and an optional right-aligned accessory (a live badge, a control).
 */
export function Panel({ title, accessory, className, bodyClassName, children }) {
  return (
    <section className={clsx('panel flex flex-col', className)}>
      {(title || accessory) && (
        <header className="flex items-center justify-between border-b border-console-600 px-4 py-3">
          {title && <h2 className="eyebrow">{title}</h2>}
          {accessory}
        </header>
      )}
      <div className={clsx('flex-1', bodyClassName ?? 'p-4')}>{children}</div>
    </section>
  );
}

/**
 * Eyebrow — the small condensed caps label used above readouts. Standalone
 * export so pages can use it outside a Panel header.
 */
export function Eyebrow({ children, className }) {
  return <span className={clsx('eyebrow', className)}>{children}</span>;
}

export default Panel;
