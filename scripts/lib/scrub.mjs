/**
 * scrub.mjs — blank out comments and string bodies while preserving offsets.
 *
 * Shared by the structural checkers so the state machine exists once. Every
 * removed character is replaced with a space (newlines kept) so that byte
 * offsets, and therefore reported line numbers, stay accurate.
 *
 * The subtlety that matters: template-literal interpolations are *code*, not
 * string text. `${storeName()}` is a real reference and `${a ? <X/> : <Y/>}`
 * contains real JSX. Blanking them wholesale makes a checker quietly blind, so
 * this walks back into code mode inside `${…}` and tracks brace depth to find
 * the matching close.
 *
 * Regex literals are blanked too, for the same reason strings are: a pattern
 * like /['"]/ or /^\s*\}/ contains characters that would otherwise be read as
 * an opening quote or an unbalanced brace. Telling a regex from a division sign
 * needs context, so `lastSig` tracks whether the previous token ended a value
 * (division) or expects an expression to follow (regex).
 */

/**
 * Keywords after which a `/` begins a regex rather than dividing. Without this,
 * `return /x/.test(s)` reads the slash as division and the pattern leaks.
 */
const EXPRESSION_KEYWORDS = new Set([
  'return', 'typeof', 'instanceof', 'in', 'of', 'new', 'delete', 'void',
  'await', 'yield', 'case', 'do', 'else', 'default',
]);

export function scrub(src) {
  let out = '';
  let i = 0;
  const n = src.length;

  // 'code' | 'line' | 'block' | 'sq' | 'dq' | 'tpl' | 'regex'
  let mode = 'code';
  let braceDepth = 0;
  /** Interpolations we are currently inside, innermost last. */
  const interp = [];
  /**
   * Last significant character of code emitted. 'v' is a synthetic marker for
   * "a value just ended" (a closed string, template or regex), which makes a
   * following `/` division rather than a new pattern.
   */
  let lastSig = null;
  /** Inside a regex character class, where `/` is literal and needs no escape. */
  let inClass = false;

  const inString = () => mode === 'sq' || mode === 'dq' || mode === 'tpl';

  /**
   * Decide whether a `/` at position `at` opens a regex literal.
   *
   * This is an allowlist of preceding characters, deliberately, because the
   * inverse rule is wrong for JSX. `</div>` and `<br />` both put a `/` where a
   * regex could otherwise begin, and reading a closing tag as a pattern blanks
   * the rest of the element — which silently turned every `</div>` into `</>`
   * and made check-jsx declare well-formed files broken. Anything not clearly
   * an operator or keyword is treated as division, so an unrecognised context
   * leaves the source alone rather than eating it.
   */
  const REGEX_PRECEDERS = new Set([
    '(', ',', '=', ':', '[', '!', '&', '|', '?', ';', '+', '-', '*', '%', '^', '~', '{',
  ]);

  const regexStartsHere = (at) => {
    if (lastSig === null) return false; // a file starting with `/` is not our problem
    if (REGEX_PRECEDERS.has(lastSig)) return true;
    if (/[A-Za-z0-9_$]/.test(lastSig)) {
      // `return /x/.test(s)` is a regex; `total / count` is division.
      let w = at - 1;
      while (w >= 0 && /\s/.test(src[w])) w -= 1;
      let word = '';
      while (w >= 0 && /[A-Za-z0-9_$]/.test(src[w])) { word = src[w] + word; w -= 1; }
      return EXPRESSION_KEYWORDS.has(word);
    }
    // Notably excluded: '<' and '>' (JSX tags), ')' ']' 'v' (a value just
    // ended, so this divides), and '}'. '}' is excluded specifically because of
    // JSX text like `<p>{a}/{b}</p>`, where treating the slash as a pattern
    // would blank everything up to the slash in the closing tag. '{' is
    // included: a `/` directly after an opening brace is never division, so
    // `pattern={/[0-9]+/}` is correctly recognised.
    return false;
  };

  while (i < n) {
    const c = src[i];
    const next = src[i + 1];

    if (mode === 'code') {
      if (c === '/' && next === '/') { mode = 'line'; out += '  '; i += 2; continue; }
      if (c === '/' && next === '*') { mode = 'block'; out += '  '; i += 2; continue; }
      if (c === '/' && regexStartsHere(i)) {
        mode = 'regex';
        inClass = false;
        out += c; // keep the delimiter; blank only the pattern body
        i += 1;
        continue;
      }
      if (c === "'") { mode = 'sq'; out += ' '; i += 1; continue; }
      if (c === '"') { mode = 'dq'; out += ' '; i += 1; continue; }
      if (c === '`') { mode = 'tpl'; out += ' '; i += 1; continue; }
      if (c === '{') { braceDepth += 1; out += c; lastSig = c; i += 1; continue; }
      if (c === '}') {
        // Closing an interpolation returns us to the template literal.
        if (interp.length > 0 && braceDepth === interp[interp.length - 1]) {
          interp.pop();
          mode = 'tpl';
          out += ' ';
          i += 1;
          continue;
        }
        braceDepth -= 1;
        out += c;
        lastSig = c;
        i += 1;
        continue;
      }
      out += c;
      if (!/\s/.test(c)) lastSig = c;
      i += 1;
      continue;
    }

    if (mode === 'regex') {
      if (c === '\\') { out += '  '; i += 2; continue; }
      if (c === '\n') {
        // A regex cannot span lines: this was division after all. Emit the
        // newline and resume rather than swallowing the rest of the file.
        mode = 'code';
        out += '\n';
        i += 1;
        continue;
      }
      if (c === '[') { inClass = true; out += ' '; i += 1; continue; }
      if (c === ']') { inClass = false; out += ' '; i += 1; continue; }
      if (c === '/' && !inClass) { mode = 'code'; lastSig = 'v'; out += c; i += 1; continue; }
      out += ' ';
      i += 1;
      continue;
    }

    if (mode === 'line') {
      if (c === '\n') { mode = 'code'; out += '\n'; } else out += ' ';
      i += 1;
      continue;
    }

    if (mode === 'block') {
      if (c === '*' && next === '/') { mode = 'code'; out += '  '; i += 2; continue; }
      out += c === '\n' ? '\n' : ' ';
      i += 1;
      continue;
    }

    // Inside some kind of string.
    if (c === '\\') { out += '  '; i += 2; continue; }

    if (mode === 'tpl' && c === '$' && next === '{') {
      // Record the depth *outside* the interpolation. Incrementing here would
      // make the matching `}` fail its comparison, leaving us stuck in code
      // mode so the literal's closing backtick opens a phantom new string.
      interp.push(braceDepth);
      mode = 'code';
      out += '  ';
      i += 2;
      continue;
    }

    const closer = mode === 'sq' ? "'" : mode === 'dq' ? '"' : '`';
    if (c === closer) { mode = 'code'; lastSig = 'v'; out += ' '; i += 1; continue; }

    out += c === '\n' ? '\n' : ' ';
    i += 1;
  }

  return {
    scrubbed: out,
    // A file that ends mid-literal or mid-comment is truncated, and anything a
    // checker reports about it afterwards is noise. An unterminated *line*
    // comment is just a missing trailing newline, so it is not an error.
    unterminated: inString() || mode === 'block' || mode === 'regex' ? mode : null,
  };
}

export default scrub;
