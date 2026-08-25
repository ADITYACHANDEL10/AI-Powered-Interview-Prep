#!/usr/bin/env node
/**
 * check-unused.mjs — report imported bindings that are never referenced.
 *
 * Unused imports are harmless at runtime but they are a reliable smell: they
 * usually mark a refactor that was left half-finished, and in a codebase that
 * claims to have no dead code they are exactly the detail a reviewer notices.
 *
 * Counts identifier occurrences outside comments and strings. JSX usage counts,
 * because `<Panel>` is a reference to `Panel`.
 *
 * Usage: node scripts/check-unused.mjs [dir...]
 */
import fs from 'node:fs';
import path from 'node:path';
import { scrub } from './lib/scrub.mjs';

const ROOTS = process.argv.length > 2
  ? process.argv.slice(2)
  : ['client/src', 'server', 'shared'];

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

const files = ROOTS.flatMap((r) => walk(r));
let total = 0;

for (const file of files) {
  const raw = fs.readFileSync(file, 'utf8');
  const { scrubbed: src } = scrub(raw);
  const unused = [];

  // Import statements are matched against the RAW source: scrub() blanks the
  // quotes around the module specifier, so matching `from '…'` on the scrubbed
  // text silently finds nothing. Usage counting still uses the scrubbed text so
  // a name mentioned only in a comment doesn't count as a reference.
  const importRe = /^\s*import\s+([\s\S]*?)\s+from\s*['"][^'"]+['"]/gm;
  for (const m of raw.matchAll(importRe)) {
    const clause = m[1].trim();
    const line = raw.slice(0, m.index).split('\n').length;
    const bindings = [];

    const braceStart = clause.indexOf('{');
    const head = (braceStart === -1 ? clause : clause.slice(0, braceStart))
      .replace(/,\s*$/, '').trim();
    if (head) bindings.push(head.replace(/^\*\s+as\s+/, '').trim());
    if (braceStart !== -1) {
      const inner = clause.slice(braceStart + 1, clause.lastIndexOf('}'));
      for (const part of inner.split(',')) {
        const piece = part.trim();
        if (!piece) continue;
        const as = piece.split(/\s+as\s+/);
        bindings.push((as[1] || as[0]).trim());
      }
    }

    for (const name of bindings) {
      if (!name || !/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(name)) continue;
      const uses = src.match(new RegExp(`\\b${name}\\b`, 'g')) || [];
      // One occurrence is the import statement itself.
      if (uses.length <= 1) unused.push(`line ${line}: '${name}' is imported but never used`);
    }
  }

  if (unused.length) {
    total += unused.length;
    console.log(`\x1b[33mWARN\x1b[0m ${file}`);
    for (const u of unused) console.log(`     ${u}`);
  }
}

console.log(total ? `\n${total} unused import(s)` : `\n${files.length} files: no unused imports`);
process.exit(total ? 1 : 0);
