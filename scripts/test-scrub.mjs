#!/usr/bin/env node
/**
 * test-scrub.mjs — tests scripts/lib/scrub.mjs.
 *
 * scrub() blanks comments and string literals while preserving every byte
 * offset, so the other checkers can scan code without tripping over a `<` in
 * prose or a brace inside a string. check-jsx and check-unused both build on
 * it, which makes it the foundation of the whole verification story: if scrub
 * is wrong, those checkers report confident nonsense in either direction.
 *
 * Both directions have already bitten during this build. A scrub bug that
 * swallowed the rest of each file made check-unused report 109 phantom unused
 * imports; a subtler one blanked a template literal's interpolation and made it
 * report a *used* binding as unused. Hence the emphasis below on template
 * interpolation and on offset preservation.
 *
 * Usage: node scripts/test-scrub.mjs
 */
import { scrub } from './lib/scrub.mjs';

let pass = 0;
const failures = [];
const check = (name, cond, detail = '') => {
  if (cond) pass += 1;
  else failures.push(`${name}${detail ? ` — ${detail}` : ''}`);
};

const s = (src) => scrub(src).scrubbed;

/* ------------------------- the core invariant ---------------------------- */
// Every checker reports line and column numbers from the scrubbed text against
// the real file. If length or line structure shifts by even one byte, every
// diagnostic points at the wrong place.

const sample = `import x from 'y';\n// a comment\nconst t = \`hi \${name} there\`;\n/* block\n   spans */\nconst u = "str";\n`;
const out = s(sample);
check('length is preserved exactly', out.length === sample.length,
  `${out.length} vs ${sample.length}`);
check('line count is preserved', out.split('\n').length === sample.split('\n').length);
check('newlines stay at the same offsets',
  [...sample].every((c, i) => (c === '\n') === (out[i] === '\n')));

/* ----------------------------- comments ---------------------------------- */

check('a line comment is blanked', !s('const a = 1; // <div> here').includes('<div>'));
check('a block comment is blanked', !s('/* <Foo/> */ const a = 1;').includes('Foo'));
check('code after a block comment survives',
  s('/* x */ const alpha = 1;').includes('alpha'));
check('a multi-line block comment is blanked throughout',
  !s('/*\n<div>\n{{{\n*/').includes('<div>'));
check('a url inside a string is not read as a comment',
  s(`const u = 'http://x.com';`).length === `const u = 'http://x.com';`.length);
check('a comment marker inside a string is not a comment',
  s(`const a = '//'; const beta = 1;`).includes('beta'));

/* ------------------------------ strings ---------------------------------- */

check('single-quoted contents are blanked', !s(`const a = 'text';`).includes('text'));
check('double-quoted contents are blanked', !s(`const a = "text";`).includes('text'));
check('an escaped quote does not end the string early',
  s(`const a = 'it\\'s'; const gamma = 1;`).includes('gamma'));
check('a backslash before a closing quote is handled',
  s(`const a = "x\\\\"; const delta = 1;`).includes('delta'));
check('the quote delimiters are blanked along with the body',
  s(`const a = 'xx';`) === 'const a =     ;',
  `got ${JSON.stringify(s(`const a = 'xx';`))}`);
check('so a caller matching a module specifier must use the raw source',
  !/from\s*['"]/.test(s(`import x from './y.js';`)),
  'this is why check-unused matches imports on raw text and counts usage on scrubbed');

/* ----------------------- template interpolation -------------------------- */
// The bug that motivated this file: `${name}` is *code*, not string content.
// Blanking it makes a used binding look unused. Getting the brace-depth
// bookkeeping wrong instead leaves the scanner stuck in code mode, so the
// closing backtick opens a phantom string that swallows the rest of the file.

check('interpolated code survives', s('const t = `hi ${userName}`;').includes('userName'));
check('literal text around it is blanked',
  !s('const t = `hello ${x} world`;').includes('hello'));
check('code after the literal survives',
  s('const t = `a ${b} c`;\nconst epsilon = 1;').includes('epsilon'),
  'the classic phantom-string failure: everything after the literal disappears');
check('nested braces inside an interpolation are tracked',
  s('const t = `${ {a: 1}.a } tail`;\nconst zeta = 2;').includes('zeta'));
check('a nested template inside an interpolation is handled',
  s('const t = `${ `inner ${deep}` } x`;\nconst eta = 3;').includes('deep')
  && s('const t = `${ `inner ${deep}` } x`;\nconst eta = 3;').includes('eta'));
check('a quote inside interpolated code does not leak',
  s("const t = `${ f('arg') } tail`;\nconst theta = 4;").includes('theta'));
check('a backtick inside a normal string is not a template',
  s(`const a = '\`'; const iota = 5;`).includes('iota'));
check('a multi-line template preserves its newlines', (() => {
  const src = 'const t = `line one\nline two`;\nconst kappa = 6;';
  const o = s(src);
  return o.split('\n').length === src.split('\n').length && o.includes('kappa');
})());

/* ---------------------------- regex literals ----------------------------- */
// A regex can contain quotes, braces and slashes that would otherwise be read
// as a string, an unbalanced brace or a comment opener.

check('a quote inside a regex does not open a string',
  s(`const re = /['"]/g; const lambda = 7;`).includes('lambda'));
check('a slash inside a character class is not a comment',
  s(`const re = /[/]/; const mu = 8;`).includes('mu'));
check('an unbalanced brace inside a regex is blanked',
  s('const re = /^\\s*\\}/; const nu = 9;').includes('nu'),
  'check-jsx counts braces, so a lone } in a pattern would be reported as real');
check('division is not mistaken for a regex',
  s('const r = a / b; const xi = 10;').includes('xi'));
check('division after a paren is not a regex',
  s('const r = (a + b) / 2; const omicron = 11;').includes('omicron'));
check('division after a value is not a regex',
  s(`const r = 'x'.length / 2; const pi = 12;`).includes('pi'));
check('a regex after return is recognised',
  !s('return /secret/.test(x);').includes('secret'));

/* -- the JSX trap --------------------------------------------------------- */
// Closing tags and self-closing tags put a `/` exactly where a regex could
// otherwise begin. Treating those as patterns blanks the rest of the element,
// which is how a "smarter" scrub once reported 17 of 24 well-formed components
// as structurally broken. Regex detection must stay an allowlist.

check('a closing tag is not read as a regex',
  s('return <div>hi</div>;').includes('</div>'),
  'if this fails, every closing tag in the codebase is being eaten');
check('a self-closing tag is not read as a regex',
  s('return <br />;').includes('<br />'));
check('a fragment close is preserved',
  s('return <>{x}</>;').includes('</>'));
check('a closing tag after an expression container is preserved',
  s('return <p>{value}</p>;').includes('</p>'));
check('a realistic element survives intact', (() => {
  const src = 'return (\n  <div className="x">\n    <Meter value={v} />\n  </div>\n);';
  const o = s(src);
  return o.includes('<Meter value={v} />') && o.includes('</div>');
})());
check('a regex in a prop still gets blanked',
  !s('<Input pattern={/[0-9]+/} />').includes('0-9'),
  'inside a JSX expression container a regex is still a regex');

/* --------------------------- unterminated input -------------------------- */
// A truncated file must be reported, not silently mangled — a caller that
// ignores this would scan garbage and report meaningless results.

check('an unterminated string is reported', scrub(`const a = 'oops;\n`).unterminated);
check('an unterminated template is reported', scrub('const t = `oops;\n').unterminated);
check('an unterminated block comment is reported', scrub('/* oops\n').unterminated);
check('well-formed source reports nothing unterminated',
  !scrub('const a = `x ${y} z`; // fine\n').unterminated);

/* ------------------------- real-world smoke test ------------------------- */
// The shape that actually appears in this codebase: JSX with an arrow function
// in a prop, a template literal, and a comment containing angle brackets.

const realistic = `
// Renders a <Meter> for each axis.
export function Row({ value }) {
  const cls = \`w-\${value > 50 ? 'full' : 'half'} text-sm\`;
  return <Meter className={cls} formatter={(v) => \`\${v}%\`} label="Pacing" />;
}
`;
const rOut = s(realistic);
check('realistic source keeps its code identifiers',
  ['Meter', 'formatter', 'className', 'value'].every((n) => rOut.includes(n)));
check('realistic source blanks its prose and literals',
  !rOut.includes('Renders a') && !rOut.includes('Pacing') && !rOut.includes('text-sm'));
check('realistic source preserves offsets', rOut.length === realistic.length);
check('realistic source is not flagged unterminated', !scrub(realistic).unterminated);

/* ---------------------------------- report -------------------------------- */

if (failures.length) {
  console.log(`\x1b[31m${failures.length} assertion(s) failed\x1b[0m`);
  for (const f of failures) console.log(`     ${f}`);
  console.log(`\n${pass} passed, ${failures.length} failed`);
  process.exit(1);
}
console.log(`${pass} scrub assertions passed`);
