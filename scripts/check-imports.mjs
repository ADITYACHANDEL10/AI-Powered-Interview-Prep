#!/usr/bin/env node
/**
 * check-imports.mjs — resolve every local import against the target's exports.
 *
 * The mistake this catches is the one that hurts most in a hand-written
 * codebase: importing a name that was never exported, or renamed. Without a
 * bundler to fail the build, a typo like `import { Callout } from './Panel.js'`
 * survives until the page blanks at runtime.
 *
 * Only relative and aliased ('@shared/…', '@/…') imports are checked — bare
 * package specifiers are dependencies, not our problem. Wildcard re-exports are
 * followed one level so barrel files don't produce false alarms.
 *
 * Usage: node scripts/check-imports.mjs
 */
import fs from 'node:fs';
import path from 'node:path';

const DEFAULT_ROOTS = ['client/src', 'server', 'shared', 'scripts'];
const ROOTS = process.argv.length > 2 ? process.argv.slice(2) : DEFAULT_ROOTS;
const ALIASES = { '@shared': 'shared', '@': 'client/src' };

function walk(dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === 'node_modules') continue;
      walk(full, out);
    } else if (/\.(jsx?|mjs)$/.test(entry.name)) out.push(full);
  }
  return out;
}

/** Strip comments and string bodies so declarations aren't matched in prose. */
function decomment(src) {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '))
    .replace(/(^|[^:])\/\/[^\n]*/g, (m, p1) => p1 + ' '.repeat(m.length - p1.length));
}

/* --------------------------- collect exports ----------------------------- */

function exportsOf(file) {
  const src = decomment(fs.readFileSync(file, 'utf8'));
  const names = new Set();
  let star = false;
  const starFrom = [];

  // export default …
  if (/^\s*export\s+default\s/m.test(src)) names.add('default');

  // export const/let/var/function/class/async function NAME
  const decl = /^\s*export\s+(?:async\s+)?(?:const|let|var|function\*?|class)\s+([A-Za-z0-9_$]+)/gm;
  for (const m of src.matchAll(decl)) names.add(m[1]);

  // export { a, b as c } [from '…']
  const braced = /^\s*export\s*\{([^}]*)\}(?:\s*from\s*['"]([^'"]+)['"])?/gm;
  for (const m of src.matchAll(braced)) {
    for (const part of m[1].split(',')) {
      const piece = part.trim();
      if (!piece) continue;
      const as = piece.split(/\s+as\s+/);
      names.add((as[1] || as[0]).trim());
    }
  }

  // export * from '…'  /  export * as ns from '…'
  const stars = /^\s*export\s+\*\s*(?:as\s+([A-Za-z0-9_$]+)\s*)?from\s*['"]([^'"]+)['"]/gm;
  for (const m of src.matchAll(stars)) {
    if (m[1]) names.add(m[1]);
    else {
      star = true;
      starFrom.push(m[2]);
    }
  }

  return { names, star, starFrom };
}

/* --------------------------- collect imports ----------------------------- */

function importsOf(file) {
  const src = decomment(fs.readFileSync(file, 'utf8'));
  const found = [];
  const re = /^\s*import\s+(?:([\s\S]*?)\s+from\s*)?['"]([^'"]+)['"]/gm;

  for (const m of re.exec.length >= 0 ? src.matchAll(re) : []) {
    const clause = (m[1] || '').trim();
    const spec = m[2];
    const line = src.slice(0, m.index).split('\n').length;
    const named = [];
    let wantsDefault = false;
    let namespace = false;

    if (clause) {
      const braceStart = clause.indexOf('{');
      const head = (braceStart === -1 ? clause : clause.slice(0, braceStart))
        .replace(/,\s*$/, '')
        .trim();
      if (head) {
        if (/^\*\s+as\s+/.test(head)) namespace = true;
        else wantsDefault = true;
      }
      if (braceStart !== -1) {
        const inner = clause.slice(braceStart + 1, clause.lastIndexOf('}'));
        for (const part of inner.split(',')) {
          const piece = part.trim();
          if (!piece) continue;
          named.push(piece.split(/\s+as\s+/)[0].trim());
        }
      }
    }
    found.push({ spec, named, wantsDefault, namespace, line });
  }
  return found;
}

/* ------------------------------- resolve --------------------------------- */

function resolve(spec, fromFile) {
  let base;
  if (spec.startsWith('.')) {
    base = path.join(path.dirname(fromFile), spec);
  } else {
    const alias = Object.keys(ALIASES)
      .sort((a, b) => b.length - a.length)
      .find((a) => spec === a || spec.startsWith(`${a}/`));
    if (!alias) return null; // bare package specifier
    base = path.join(ALIASES[alias], spec.slice(alias.length).replace(/^\//, ''));
  }

  const candidates = [
    base,
    `${base}.js`,
    `${base}.jsx`,
    `${base}.mjs`,
    path.join(base, 'index.js'),
    path.join(base, 'index.jsx'),
  ];
  // A '.js' specifier may legitimately point at a '.jsx' file only if the
  // bundler rewrites it — Vite does not, so report the real file that exists.
  for (const c of candidates) {
    if (fs.existsSync(c) && fs.statSync(c).isFile()) return c;
  }
  return { missing: base };
}

const cache = new Map();
function exportsCached(file) {
  if (!cache.has(file)) cache.set(file, exportsOf(file));
  return cache.get(file);
}

function hasExport(file, name, depth = 0) {
  const info = exportsCached(file);
  if (info.names.has(name)) return true;
  if (info.star && depth < 3) {
    for (const spec of info.starFrom) {
      const target = resolve(spec, file);
      if (target && !target.missing && hasExport(target, name, depth + 1)) return true;
    }
  }
  return false;
}

/* --------------------------------- run ----------------------------------- */

const files = ROOTS.flatMap((r) => walk(r));
let problems = 0;

for (const file of files) {
  const issues = [];
  for (const imp of importsOf(file)) {
    const target = resolve(imp.spec, file);
    if (target === null) continue;
    if (target.missing) {
      issues.push(`line ${imp.line}: '${imp.spec}' does not resolve to a file`);
      continue;
    }
    if (imp.namespace) continue;
    if (imp.wantsDefault && !hasExport(target, 'default')) {
      issues.push(`line ${imp.line}: '${imp.spec}' has no default export`);
    }
    for (const name of imp.named) {
      if (!hasExport(target, name)) {
        issues.push(`line ${imp.line}: '${name}' is not exported by '${imp.spec}'`);
      }
    }
  }

  if (issues.length) {
    problems += 1;
    console.log(`\x1b[31mFAIL\x1b[0m ${file}`);
    for (const i of issues) console.log(`     ${i}`);
  }
}

console.log(
  problems
    ? `\n${problems} file(s) with unresolved imports`
    : `\n${files.length} files: every local import resolves to a real export`,
);
process.exit(problems ? 1 : 0);
