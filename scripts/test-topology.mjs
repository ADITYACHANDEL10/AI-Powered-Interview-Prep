#!/usr/bin/env node
/**
 * test-topology.mjs — tests the design grader, and the contract between the
 * client's palette and the server's rules engine.
 *
 * The coupling here is invisible and easy to break: every palette entry writes
 * `data.kind`, and the grader recognises components solely by that string. A
 * typo — 'loadbalancer' for 'loadBalancer' — produces no error anywhere. The
 * canvas still draws, the grader still returns a score, and the score is
 * quietly wrong because it thinks there is no load balancer. So the first test
 * asserts the two vocabularies are identical.
 *
 * Usage: node scripts/test-topology.mjs
 */
import { loadPalette } from './lib/loadPalette.mjs';
import { NODE_KINDS, reviewTopology, formatReportForPrompt } from '../server/services/topologyRules.js';

const { NODE_CATALOG, EXAMPLE_TOPOLOGY, buildExample, paletteKey } = await loadPalette();

let pass = 0;
const failures = [];
const check = (name, cond, detail = '') => {
  if (cond) pass += 1;
  else failures.push(`${name}${detail ? ` — ${detail}` : ''}`);
};

/* ------------------------- the palette/grader contract -------------------- */

const paletteKinds = [...new Set(NODE_CATALOG.map((e) => e.kind))];
const graderKinds = NODE_KINDS.map((k) => (typeof k === 'string' ? k : k.id ?? k.kind));

for (const kind of paletteKinds) {
  check(`palette kind '${kind}' is known to the grader`,
    graderKinds.includes(kind),
    `grader knows: ${graderKinds.join(', ')}`);
}

check('every palette entry declares a kind', NODE_CATALOG.every((e) => typeof e.kind === 'string' && e.kind));
check('every palette entry has a label', NODE_CATALOG.every((e) => typeof e.label === 'string' && e.label));
check('palette keys are unique',
  new Set(NODE_CATALOG.map(paletteKey)).size === NODE_CATALOG.length,
  'two entries share a paletteKey, so React keys would collide');

/* ------------------------------ the worked example ------------------------ */

const example = buildExample();
check('buildExample returns nodes and edges',
  Array.isArray(example.nodes) && Array.isArray(example.edges) && example.nodes.length > 0);
check('buildExample is a fresh object each call',
  buildExample().nodes !== example.nodes,
  'a shared array would let one canvas mutate another');
check('every example node carries data.kind',
  example.nodes.every((n) => typeof n.data?.kind === 'string'));
check('every example node kind is grader-recognised',
  example.nodes.every((n) => graderKinds.includes(n.data.kind)),
  example.nodes.filter((n) => !graderKinds.includes(n.data.kind)).map((n) => n.data.kind).join(', '));
check('every example edge connects real nodes', (() => {
  const ids = new Set(example.nodes.map((n) => n.id));
  return example.edges.every((e) => ids.has(e.source) && ids.has(e.target));
})());
check('no example edge is a self-loop', example.edges.every((e) => e.source !== e.target));
check('example node ids are unique',
  new Set(example.nodes.map((n) => n.id)).size === example.nodes.length);

// The reference architecture is offered to the user as a good answer. If it
// does not grade well, it is not a good answer.
// buildExample(), not EXAMPLE_TOPOLOGY: the compact literal stores `kind` at the
// top level and edges as [source, target] pairs, which the grader reads as an
// edgeless graph of unknown components. buildExample() produces the React Flow
// shape the canvas actually submits, so that is what must be graded.
const exampleReview = reviewTopology(example);
check('the reference architecture grades highly',
  exampleReview.score >= 90,
  `scored ${exampleReview.score}: ${(exampleReview.findings || []).map((f) => f.title).join('; ')}`);
check('the reference architecture has no critical findings',
  !(exampleReview.findings || []).some((f) => f.severity === 'critical'),
  (exampleReview.findings || []).map((f) => f.title).join('; '));
check('the reference architecture reports strengths',
  Array.isArray(exampleReview.strengths) && exampleReview.strengths.length > 0);

/* -------------------------------- grader shape ---------------------------- */

check('review always returns a numeric 0-100 score',
  [EXAMPLE_TOPOLOGY, { nodes: [], edges: [] }, {}].every((t) => {
    const r = reviewTopology(t);
    return Number.isFinite(r.score) && r.score >= 0 && r.score <= 100;
  }));
check('an empty canvas does not throw and scores low',
  reviewTopology({ nodes: [], edges: [] }).score < 40,
  `got ${reviewTopology({ nodes: [], edges: [] }).score}`);
check('review tolerates malformed input',
  [null, undefined, { nodes: null }, { nodes: [{}], edges: null }].every((t) => {
    try {
      const r = reviewTopology(t);
      return Number.isFinite(r.score);
    } catch {
      return false;
    }
  }));

const findingKeys = (exampleReview.findings || []).concat(
  reviewTopology({ nodes: [{ id: 'a', data: { kind: 'server' } }], edges: [] }).findings || [],
);
check('every finding carries a ruleId the UI can key on',
  findingKeys.every((f) => typeof f.ruleId === 'string' && f.ruleId.length > 0),
  'ReportPage and SystemDesignRoom use finding.ruleId as the React key');
check('every finding carries a title and detail',
  findingKeys.every((f) => f.title && f.detail));
check('every finding severity is one the UI styles',
  findingKeys.every((f) => ['critical', 'major', 'minor'].includes(f.severity)),
  [...new Set(findingKeys.map((f) => f.severity))].join(', '));
check('finding nodeIds, when present, are an array',
  findingKeys.every((f) => f.nodeIds === undefined || Array.isArray(f.nodeIds)),
  'SystemDesignRoom flatMaps nodeIds to highlight nodes');

/* ----------------------------- known bad designs -------------------------- */

// A single server with a database and nothing else: no load balancer, no cache.
const naive = {
  nodes: [
    { id: 'c1', data: { kind: 'client' } },
    { id: 's1', data: { kind: 'server' } },
    { id: 'd1', data: { kind: 'database' } },
  ],
  edges: [
    { id: 'e1', source: 'c1', target: 's1' },
    { id: 'e2', source: 's1', target: 'd1' },
  ],
};
const naiveReview = reviewTopology(naive);
check('a naive design scores below the reference',
  naiveReview.score < exampleReview.score,
  `${naiveReview.score} vs ${exampleReview.score}`);
check('a naive design produces actionable findings',
  (naiveReview.findings || []).length > 0);

// An orphan node connected to nothing at all should be noticed.
const orphaned = {
  nodes: [...naive.nodes, { id: 'cache1', data: { kind: 'cache' } }],
  edges: [...naive.edges],
};
check('a disconnected component is reported',
  reviewTopology(orphaned).findings.some((f) => /connect|orphan|isolat|unused|wire/i.test(`${f.title} ${f.detail}`)),
  reviewTopology(orphaned).findings.map((f) => f.title).join('; '));

/* ------------------------------ prompt grounding -------------------------- */

const prompt = formatReportForPrompt(exampleReview);
check('formatReportForPrompt returns a non-empty string',
  typeof prompt === 'string' && prompt.trim().length > 0);
check('the prompt carries the verified score',
  prompt.includes(String(exampleReview.score)),
  'the LLM must be grounded in the deterministic result, not asked to invent one');

/* ---------------------------------- report -------------------------------- */

if (failures.length) {
  console.log(`\x1b[31m${failures.length} assertion(s) failed\x1b[0m`);
  for (const f of failures) console.log(`     ${f}`);
  console.log(`\n${pass} passed, ${failures.length} failed`);
  process.exit(1);
}
console.log(`${pass} topology assertions passed (reference architecture: ${exampleReview.score}/100)`);
