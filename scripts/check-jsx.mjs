#!/usr/bin/env node
/**
 * check-jsx.mjs — a dependency-free structural checker for the client source.
 *
 * `node --check` cannot parse JSX and the npm registry is unavailable in some
 * environments, so this exists to catch the structural mistakes that actually
 * happen when hand-writing components: an unclosed tag, an unbalanced brace, a
 * stray quote. It is not a substitute for a real parser and does not attempt to
 * validate semantics — it validates that the file is *shaped* like valid JSX.
 *
 * Usage: node scripts/check-jsx.mjs [dir]
 */
import fs from 'node:fs';
import path from 'node:path';
import { scrub } from './lib/scrub.mjs';

const root = process.argv[2] || 'client/src';

/** Void HTML elements never need a closing tag. */
const VOID_TAGS = new Set([
  'area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input',
  'link', 'meta', 'param', 'source', 'track', 'wbr',
]);

function walk(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === 'node_modules') continue;
      walk(full, out);
    } else if (/\.(jsx?|mjs)$/.test(entry.name)) out.push(full);
  }
  return out;
}

const lineOf = (src, index) => src.slice(0, index).split('\n').length;

function checkBrackets(stripped, src) {
  const pairs = { ')': '(', ']': '[', '}': '{' };
  const stack = [];
  const errors = [];

  for (let i = 0; i < stripped.length; i += 1) {
    const c = stripped[i];
    if (c === '(' || c === '[' || c === '{') stack.push({ c, i });
    else if (pairs[c]) {
      const top = stack.pop();
      if (!top) {
        errors.push(`line ${lineOf(src, i)}: unexpected closing '${c}'`);
      } else if (top.c !== pairs[c]) {
        errors.push(
          `line ${lineOf(src, i)}: '${c}' closes '${top.c}' opened on line ${lineOf(src, top.i)}`,
        );
      }
    }
  }
  for (const left of stack) {
    errors.push(`line ${lineOf(src, left.i)}: unclosed '${left.c}'`);
  }
  return errors;
}

/**
 * Keywords that can be immediately followed by an expression. `return <span>`
 * ends in an identifier character, so without this list the `n` of `return`
 * would make every single-line component read as a comparison.
 */
const EXPRESSION_KEYWORDS = new Set([
  'return', 'typeof', 'instanceof', 'in', 'of', 'new', 'delete', 'void',
  'await', 'yield', 'case', 'do', 'else', 'default',
]);

/**
 * JSX tag balance.
 *
 * A regex cannot do this job: `formatter={(v) => ...}` contains a `>` that is
 * not the end of the tag, and `accessory={<Pill/>}` nests a whole element
 * inside an attribute. So this scans characters instead, tracking brace depth
 * so a `>` only terminates a tag at depth zero, and skipping braced attribute
 * expressions wholesale (they are balanced, so skipping them is safe).
 *
 * The other trap is that `<` is usually the less-than operator. A tag only
 * starts where an expression could start, so a `<` preceded by an identifier,
 * `)`, `]` or a digit is treated as a comparison — which is what makes
 * `while (i < size)` and `if (clarity < 0.35)` scan cleanly.
 */
function checkTags(stripped, src) {
  const errors = [];
  const stack = [];
  const n = stripped.length;
  const isIdent = (c) => c !== undefined && /[A-Za-z0-9_$)\]]/.test(c);

  let i = 0;
  while (i < n) {
    if (stripped[i] !== '<') {
      i += 1;
      continue;
    }

    // Look back for the nearest non-whitespace character.
    let k = i - 1;
    while (k >= 0 && /\s/.test(stripped[k])) k -= 1;
    const prev = k >= 0 ? stripped[k] : undefined;

    const after = stripped[i + 1];

    // Closing tag or fragment close.
    if (after === '/') {
      let j = i + 2;
      while (j < n && /\s/.test(stripped[j])) j += 1;
      let name = '';
      while (j < n && /[A-Za-z0-9.]/.test(stripped[j])) {
        name += stripped[j];
        j += 1;
      }
      while (j < n && stripped[j] !== '>') j += 1;

      const top = stack.pop();
      if (!top) {
        errors.push(
          `line ${lineOf(src, i)}: closing </${name || ''}> with nothing open`,
        );
      } else if (top.name !== name) {
        errors.push(
          `line ${lineOf(src, i)}: </${name || ''}> closes <${top.name || ''}> opened on line ${lineOf(src, top.index)}`,
        );
      }
      i = j + 1;
      continue;
    }

    // Fragment open: exactly `<>`.
    if (after === '>') {
      stack.push({ name: '', index: i });
      i += 2;
      continue;
    }

    // Not a tag name, and not a fragment — it's an operator.
    if (after === undefined || !/[A-Za-z]/.test(after)) {
      i += 1;
      continue;
    }

    // A `<` in operand position is a comparison, not a tag — unless what
    // precedes it is a keyword that expects an expression to follow.
    if (isIdent(prev)) {
      let w = k;
      let word = '';
      while (w >= 0 && /[A-Za-z0-9_$]/.test(stripped[w])) {
        word = stripped[w] + word;
        w -= 1;
      }
      if (!EXPRESSION_KEYWORDS.has(word)) {
        i += 1;
        continue;
      }
    }

    let j = i + 1;
    let name = '';
    while (j < n && /[A-Za-z0-9.]/.test(stripped[j])) {
      name += stripped[j];
      j += 1;
    }

    // Scan the attribute region, honouring brace nesting.
    let depth = 0;
    let selfClosing = false;
    let closed = false;
    while (j < n) {
      const c = stripped[j];
      if (c === '{') depth += 1;
      else if (c === '}') depth -= 1;
      else if (c === '>' && depth === 0) {
        let b = j - 1;
        while (b > i && /\s/.test(stripped[b])) b -= 1;
        selfClosing = stripped[b] === '/';
        closed = true;
        break;
      }
      j += 1;
    }

    if (!closed) {
      errors.push(`line ${lineOf(src, i)}: <${name} has no closing '>'`);
      break;
    }

    if (!selfClosing && !VOID_TAGS.has(name)) {
      stack.push({ name, index: i });
    }
    i = j + 1;
  }

  for (const open of stack) {
    errors.push(
      `line ${lineOf(src, open.index)}: <${open.name || ''}> is never closed`,
    );
  }
  return errors;
}

/* ------------------------------- run ------------------------------------- */

if (!fs.existsSync(root)) {
  console.error(`check-jsx: ${root} does not exist`);
  process.exit(1);
}

const files = walk(root);
let failed = 0;

for (const file of files) {
  const src = fs.readFileSync(file, 'utf8');
  const { scrubbed: stripped, unterminated } = scrub(src);

  const errors = [];
  if (unterminated) errors.push(`unterminated string literal (${unterminated})`);
  errors.push(...checkBrackets(stripped, src));
  errors.push(...checkTags(stripped, src));

  if (errors.length) {
    failed += 1;
    console.log(`\x1b[31mFAIL\x1b[0m ${file}`);
    for (const e of errors.slice(0, 8)) console.log(`     ${e}`);
    if (errors.length > 8) console.log(`     …and ${errors.length - 8} more`);
  } else {
    console.log(`\x1b[32m ok \x1b[0m ${file}`);
  }
}

console.log(`\n${files.length - failed}/${files.length} files structurally clean`);
process.exit(failed ? 1 : 0);
