#!/usr/bin/env node
/**
 * verify.mjs — run every static check, plus the behavioural tests for the pure
 * scoring/analysis logic, and summarise.
 *
 * This exists because the project has to be verifiable before `npm install` has
 * ever run: none of these checks require a dependency. It is not a substitute
 * for `npm run build` and does not claim to be — it catches the classes of
 * mistake that are cheap to catch and expensive to discover in a browser.
 *
 * Usage: node scripts/verify.mjs
 */
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const run = promisify(execFile);
const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, '..');

const CHECKS = [
  ['syntax   ', 'check-syntax.mjs', [], 'node --check over server, shared and scripts'],
  ['jsx      ', 'check-jsx.mjs', ['client/src'], 'tag and bracket balance in client components'],
  ['imports  ', 'check-imports.mjs', [], 'every local import resolves to a real export'],
  ['unused   ', 'check-unused.mjs', [], 'no imported binding left unreferenced'],
  ['scrub    ', 'test-scrub.mjs', [], 'the comment/string blanker the checkers depend on'],
  ['scoring  ', 'test-scoring.mjs', [], 'shared scoring behaves as specified'],
  ['delivery ', 'test-delivery.mjs', [], 'filler lexicon and pitch detection'],
  ['topology ', 'test-topology.mjs', [], 'palette kinds match the grader; reference design grades clean'],
];

let failures = 0;
const results = [];

for (const [label, script, args, blurb] of CHECKS) {
  const started = Date.now();
  let ok = true;
  let output = '';
  try {
    const { stdout } = await run(process.execPath, [path.join(here, script), ...args], {
      cwd: repo,
      maxBuffer: 8 * 1024 * 1024,
    });
    output = stdout;
  } catch (err) {
    ok = false;
    failures += 1;
    output = String(err.stdout || '') + String(err.stderr || '');
  }
  const ms = Date.now() - started;
  results.push({ label, blurb, ok, output: output.trimEnd(), ms });
  console.log(
    `${ok ? '\x1b[32m PASS \x1b[0m' : '\x1b[31m FAIL \x1b[0m'} ${label} ${blurb} \x1b[2m(${ms}ms)\x1b[0m`,
  );
  if (!ok) {
    for (const line of output.trimEnd().split('\n')) console.log(`         ${line}`);
  }
}

console.log('');
if (failures) {
  console.log(`\x1b[31m${failures} of ${CHECKS.length} checks failed.\x1b[0m`);
} else {
  console.log(`\x1b[32mAll ${CHECKS.length} checks passed.\x1b[0m`);
  console.log(
    '\x1b[2mStatic checks only — run `npm run setup` then `npm run build` for a real bundle.\x1b[0m',
  );
}
process.exit(failures ? 1 : 0);
