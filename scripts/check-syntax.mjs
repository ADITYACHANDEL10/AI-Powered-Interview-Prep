#!/usr/bin/env node
/**
 * check-syntax.mjs — run the real Node parser over every non-JSX source file.
 *
 * `node --check` is the strongest guarantee available without installing
 * anything: it is the actual V8 parser, so a pass means the file genuinely
 * parses. It cannot handle JSX, which is why check-jsx.mjs exists alongside it
 * for client components.
 *
 * Usage: node scripts/check-syntax.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const run = promisify(execFile);
const ROOTS = process.argv.length > 2 ? process.argv.slice(2) : ['server', 'shared', 'scripts'];

function walk(dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === 'node_modules') continue;
      walk(full, out);
    } else if (/\.(js|mjs)$/.test(entry.name)) out.push(full);
  }
  return out;
}

const files = ROOTS.flatMap((r) => walk(r));
let failed = 0;

for (const file of files) {
  try {
    await run(process.execPath, ['--check', file]);
  } catch (err) {
    failed += 1;
    const detail = String(err.stderr || err.message)
      .split('\n')
      .filter((l) => l.trim())
      .slice(0, 4)
      .join('\n     ');
    console.log(`\x1b[31mFAIL\x1b[0m ${file}\n     ${detail}`);
  }
}

console.log(
  failed
    ? `\n${files.length - failed}/${files.length} files parse; ${failed} failed`
    : `\n${files.length} files parse cleanly (node --check)`,
);
process.exit(failed ? 1 : 0);
