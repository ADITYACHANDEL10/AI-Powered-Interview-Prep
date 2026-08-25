/**
 * loadClientModule.mjs — evaluate a browser module in a bare `node` process.
 *
 * The client's most failure-prone logic is pure: the filler lexicon, the
 * autocorrelation pitch detector, the node palette. None of it touches the DOM.
 * But every one of those files sits in a module that imports `react` or
 * `lucide-react` and is addressed through Vite's `@shared` alias, so `node`
 * cannot import it directly — which is exactly why that logic had no tests.
 *
 * The alternative was copying the logic into the tests, where it would silently
 * drift from the shipped version and the tests would keep passing while the
 * product broke. So instead this reads the real source and rewrites only its
 * import statements:
 *
 *   - packages that exist purely for rendering  -> inert stubs
 *   - '@shared/...' and './...' specifiers      -> absolute file:// URLs
 *
 * The module body is untouched. What gets tested is what ships.
 *
 * A data: URL is used rather than a temporary file because the workspace is a
 * mounted directory where unlink is not permitted, so a scratch file could not
 * be cleaned up afterwards.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(here, '../..');

/** Mirrors the `resolve.alias` block in client/vite.config.js. */
const ALIASES = [
  ['@shared', path.join(ROOT, 'shared')],
  ['@', path.join(ROOT, 'client/src')],
];

/**
 * Packages replaced with stubs. These are all render-time concerns; none of
 * them participate in the logic under test. Anything NOT on this list throws,
 * so a new runtime dependency can never be silently stubbed out from under a
 * test that depends on its behaviour.
 */
const STUBBED = new Set([
  'react',
  'react-dom',
  'react-router-dom',
  'lucide-react',
  'framer-motion',
  '@xyflow/react',
  'recharts',
  'socket.io-client',
  'axios',
]);

/**
 * A stub that tolerates any shape a render library is used in: called as a
 * function, spread as an object, read for nested properties, or rendered as a
 * component. `$stub` reports its provenance so a test asserting on real data
 * can tell it apart from a genuine value.
 */
const STUB_PRELUDE = `
const __mkStub = (name) => new Proxy(function stub() {}, {
  get: (_t, prop) => (prop === '$stub' ? name
    : prop === Symbol.toPrimitive ? () => \`[stub \${name}]\`
    : prop === 'toString' ? () => \`[stub \${name}]\`
    : __mkStub(\`\${name}.\${String(prop)}\`)),
  apply: () => undefined,
  construct: () => ({}),
});
`;

/** Matches both `import ... from '<spec>'` and bare `import '<spec>'`. */
const IMPORT_RE = /^[ \t]*import\s+(?:([\s\S]*?)\s+from\s*)?['"]([^'"]+)['"][ \t]*;?/gm;
/** Re-exports need their specifier rewritten too, but keep their clause. */
const REEXPORT_RE = /^[ \t]*export\s+([\s\S]*?)\s+from\s*['"]([^'"]+)['"][ \t]*;?/gm;

/**
 * Turn an import clause into `const` declarations bound to stubs.
 * Handles `d`, `{ a, b as c }`, `* as ns`, `d, { a }`, and a bare side-effect
 * import (which needs no bindings at all).
 */
function stubDeclarations(clause, spec) {
  if (!clause) return ''; // side-effect only import

  const decls = [];
  const named = clause.match(/\{([\s\S]*)\}/);
  const beforeBraces = clause.replace(/\{[\s\S]*\}/, '').replace(/,\s*$/, '').trim();

  if (beforeBraces) {
    const ns = beforeBraces.match(/^\*\s+as\s+([A-Za-z0-9_$]+)$/);
    if (ns) {
      decls.push(`const ${ns[1]} = __mkStub('${spec}');`);
    } else if (/^[A-Za-z0-9_$]+$/.test(beforeBraces)) {
      decls.push(`const ${beforeBraces} = __mkStub('${spec}:default');`);
    } else {
      throw new Error(`loadClientModule: cannot parse import clause "${clause}" from '${spec}'`);
    }
  }

  if (named) {
    for (const raw of named[1].split(',')) {
      const part = raw.trim();
      if (!part) continue;
      // `useState` or `pitchLabel as labelFor` — bind the *local* name.
      const local = part.split(/\s+as\s+/).pop().trim();
      if (!/^[A-Za-z0-9_$]+$/.test(local)) {
        throw new Error(`loadClientModule: cannot parse binding "${part}" from '${spec}'`);
      }
      decls.push(`const ${local} = __mkStub('${spec}:${local}');`);
    }
  }

  return decls.join('\n');
}

/** Resolve an alias or relative specifier to an absolute path, or null. */
function resolveLocal(spec, fromDir) {
  let resolved = null;

  if (spec.startsWith('.')) {
    resolved = path.resolve(fromDir, spec);
  } else {
    for (const [alias, target] of ALIASES) {
      if (spec === alias || spec.startsWith(`${alias}/`)) {
        resolved = path.join(target, spec.slice(alias.length));
        break;
      }
    }
  }
  if (!resolved) return null;

  // Tolerate extensionless specifiers the bundler would have resolved.
  const candidates = [resolved, `${resolved}.js`, `${resolved}.jsx`, path.join(resolved, 'index.js')];
  return candidates.find((c) => fs.existsSync(c) && fs.statSync(c).isFile()) || resolved;
}

/**
 * Load `absPath` with its imports rewritten, returning the module namespace.
 */
export async function loadClientModule(absPath) {
  const file = path.resolve(ROOT, absPath);
  if (!fs.existsSync(file)) {
    throw new Error(`loadClientModule: no such file: ${file}`);
  }
  const src = fs.readFileSync(file, 'utf8');
  const dir = path.dirname(file);

  const prelude = [];
  let out = src;

  const rewriteSpecifier = (whole, clause, spec, keepClause) => {
    if (STUBBED.has(spec)) {
      if (keepClause) {
        throw new Error(`loadClientModule: cannot re-export from stubbed package '${spec}'`);
      }
      prelude.push(stubDeclarations(clause, spec));
      // Blank the statement but keep the line count, so any stack trace from
      // the evaluated module still points at the right line of real source.
      return whole.replace(/[^\n]/g, ' ');
    }

    const local = resolveLocal(spec, dir);
    if (local) {
      if (local.endsWith('.jsx')) {
        throw new Error(
          `loadClientModule: ${path.basename(file)} imports JSX ('${spec}'), which node cannot parse. ` +
            'Extract the logic under test into a .js module.',
        );
      }
      if (!fs.existsSync(local)) {
        throw new Error(`loadClientModule: '${spec}' in ${path.basename(file)} resolves to a missing file: ${local}`);
      }
      const url = pathToFileURL(local).href;
      return whole.replace(/['"][^'"]+['"]/, `'${url}'`);
    }

    throw new Error(
      `loadClientModule: ${path.basename(file)} imports '${spec}', which is neither a local ` +
        'module nor a known render-only package. Add it to STUBBED if it is safe to stub.',
    );
  };

  out = out.replace(IMPORT_RE, (whole, clause, spec) => rewriteSpecifier(whole, clause, spec, false));
  out = out.replace(REEXPORT_RE, (whole, clause, spec) => rewriteSpecifier(whole, clause, spec, true));

  const stubs = prelude.filter(Boolean).join('\n');
  const rewritten = `${STUB_PRELUDE}\n${stubs}\n${out}`;

  const url = `data:text/javascript;charset=utf-8,${encodeURIComponent(rewritten)}`;
  return import(url);
}

export default loadClientModule;
