/**
 * Tiny classnames joiner. We don't pull in the `clsx` package for this — it is
 * eight lines and avoids a dependency for something this small.
 *
 * Accepts strings, arrays, and objects ({ 'class': truthy }); ignores falsey.
 */
export function clsx(...args) {
  const out = [];
  for (const arg of args) {
    if (!arg) continue;
    if (typeof arg === 'string' || typeof arg === 'number') {
      out.push(String(arg));
    } else if (Array.isArray(arg)) {
      const inner = clsx(...arg);
      if (inner) out.push(inner);
    } else if (typeof arg === 'object') {
      for (const [key, value] of Object.entries(arg)) {
        if (value) out.push(key);
      }
    }
  }
  return out.join(' ');
}

export default clsx;
