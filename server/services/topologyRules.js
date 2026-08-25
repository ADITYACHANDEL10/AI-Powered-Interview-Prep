/**
 * Deterministic architecture review for a React Flow topology.
 *
 * This exists for three reasons:
 *  1. It grades system-design rounds with zero network calls, so the product
 *     works with no API key.
 *  2. When a hosted model IS configured, this report is fed to it as ground
 *     truth. The model then writes the prose. It never has to *discover* that a
 *     load balancer is a single point of failure, which is exactly the kind of
 *     thing models state inconsistently between runs.
 *  3. It's testable. Graph in, findings out, no randomness.
 *
 * A "finding" is a defect. A "strength" is a rule the candidate satisfied.
 */

export const NODE_KINDS = [
  'client',
  'loadBalancer',
  'apiGateway',
  'server',
  'database',
  'cache',
  'queue',
];

const SEVERITY_PENALTY = { critical: 22, major: 12, minor: 5 };
const SEVERITY_RANK = { critical: 0, major: 1, minor: 2 };

/**
 * A missing client or missing application tier is not a defect within an
 * architecture — it means there isn't an architecture to grade yet. These carry
 * an outsized penalty so a canvas with one stray box cannot score in the 50s.
 */
const RULE_PENALTY_OVERRIDE = {
  'no-client': 45,
  'no-server': 45,
};


/** React Flow gives us `type` (the registered node type) and free-form `data`. */
function kindOf(node) {
  const raw = String(node?.data?.kind || node?.type || '').trim();
  const normalised = raw.charAt(0).toLowerCase() + raw.slice(1);
  const aliases = {
    client: 'client',
    browser: 'client',
    user: 'client',
    loadbalancer: 'loadBalancer',
    loadBalancer: 'loadBalancer',
    lb: 'loadBalancer',
    apigateway: 'apiGateway',
    apiGateway: 'apiGateway',
    gateway: 'apiGateway',
    nodeserver: 'server',
    nodeServer: 'server',
    server: 'server',
    api: 'server',
    database: 'database',
    db: 'database',
    sql: 'database',
    nosql: 'database',
    rediscache: 'cache',
    redisCache: 'cache',
    cache: 'cache',
    redis: 'cache',
    messagequeue: 'queue',
    messageQueue: 'queue',
    queue: 'queue',
    kafka: 'queue',
  };
  return aliases[normalised] || aliases[normalised.toLowerCase()] || normalised;
}

const labelOf = (node) => node?.data?.label || node?.data?.kind || node?.type || node?.id;

/**
 * Build an undirected + directed adjacency view of the graph.
 * Candidates draw edges in whichever direction feels natural, so most rules
 * reason over the undirected view and only flow-direction rules use `out`/`in`.
 */
function indexGraph(nodes, edges) {
  const byId = new Map(nodes.map((n) => [String(n.id), n]));
  const out = new Map();
  const inn = new Map();
  const undirected = new Map();

  for (const id of byId.keys()) {
    out.set(id, new Set());
    inn.set(id, new Set());
    undirected.set(id, new Set());
  }

  for (const edge of edges) {
    const a = String(edge.source);
    const b = String(edge.target);
    if (!byId.has(a) || !byId.has(b) || a === b) continue;
    out.get(a).add(b);
    inn.get(b).add(a);
    undirected.get(a).add(b);
    undirected.get(b).add(a);
  }

  return { byId, out, inn, undirected };
}

function groupByKind(nodes) {
  const groups = new Map();
  for (const node of nodes) {
    const kind = kindOf(node);
    if (!groups.has(kind)) groups.set(kind, []);
    groups.get(kind).push(node);
  }
  return groups;
}

/** Breadth-first reachability over the undirected view. */
function reaches(graph, fromIds, predicate) {
  const seen = new Set();
  const queue = [...fromIds.map(String)];
  while (queue.length) {
    const current = queue.shift();
    if (seen.has(current)) continue;
    seen.add(current);
    const node = graph.byId.get(current);
    if (node && predicate(node)) return true;
    for (const next of graph.undirected.get(current) || []) {
      if (!seen.has(next)) queue.push(next);
    }
  }
  return false;
}

/**
 * Rule set. Each rule returns a finding object when it fires, or null.
 * `appliesWhen` keeps rules from reporting nonsense on near-empty canvases
 * (there's no point complaining about cache strategy when there's no database).
 */
const RULES = [
  {
    id: 'no-client',
    severity: 'critical',
    appliesWhen: () => true,
    check: ({ kinds }) =>
      kinds.get('client')?.length
        ? null
        : {
            title: 'No client or entry point',
            detail:
              'The diagram never shows where traffic originates. Start every topology at the client so the request path can be traced end to end.',
            fix: 'Add a Client node and connect it to your ingress tier.',
          },
  },
  {
    id: 'no-server',
    severity: 'critical',
    appliesWhen: () => true,
    check: ({ kinds }) =>
      kinds.get('server')?.length
        ? null
        : {
            title: 'No application tier',
            detail:
              'There is no server to execute business logic. Requests currently have nowhere to be handled.',
            fix: 'Add at least one Node Server between your ingress and your data stores.',
          },
  },
  {
    id: 'orphan-nodes',
    severity: 'major',
    appliesWhen: ({ nodes }) => nodes.length > 1,
    check: ({ nodes, graph }) => {
      const orphans = nodes.filter((n) => (graph.undirected.get(String(n.id)) || new Set()).size === 0);
      if (!orphans.length) return null;
      return {
        title: `${orphans.length} unconnected component${orphans.length > 1 ? 's' : ''}`,
        detail: `${orphans
          .map(labelOf)
          .join(', ')} ${orphans.length > 1 ? 'are' : 'is'} on the canvas but wired to nothing. An interviewer reads an unconnected box as a component you named but could not place in the request path.`,
        fix: 'Either connect each component or remove it.',
        nodeIds: orphans.map((n) => String(n.id)),
      };
    },
  },
  {
    id: 'lb-single-point-of-failure',
    severity: 'critical',
    appliesWhen: ({ kinds }) => (kinds.get('loadBalancer')?.length || 0) === 1,
    check: ({ kinds, graph }) => {
      const lb = kinds.get('loadBalancer')[0];
      const fanout = [...(graph.undirected.get(String(lb.id)) || [])]
        .map((id) => graph.byId.get(id))
        .filter((n) => kindOf(n) === 'server');
      if (fanout.length >= 2) return null;
      return {
        title: 'Single point of failure at the load balancer',
        detail:
          fanout.length <= 1
            ? `The load balancer fans out to ${fanout.length} server${fanout.length === 1 ? '' : 's'}, so it adds a hop without adding redundancy. If that one instance dies the system is down.`
            : 'The load balancer has no redundant path.',
        fix: 'Balance across two or more application servers, and say out loud that the LB itself needs a standby or a managed multi-AZ equivalent.',
        nodeIds: [String(lb.id)],
      };
    },
  },
  {
    id: 'no-load-balancer',
    severity: 'major',
    appliesWhen: ({ kinds }) => (kinds.get('server')?.length || 0) >= 1 && !kinds.get('loadBalancer')?.length,
    check: ({ kinds }) => ({
      title: 'No load balancer in front of the application tier',
      detail: `Traffic reaches ${kinds.get('server').length === 1 ? 'a single server' : 'servers'} directly, which gives you no horizontal scaling and no way to drain an instance for deploys.`,
      fix: 'Put a Load Balancer between the client (or gateway) and the servers.',
    }),
  },
  {
    id: 'missing-cache',
    severity: 'major',
    appliesWhen: ({ kinds }) => (kinds.get('database')?.length || 0) >= 1,
    check: ({ kinds }) =>
      kinds.get('cache')?.length
        ? null
        : {
            title: 'Missing Redis cache for database read optimisation',
            detail:
              'Every read goes to the database. For any read-heavy path this is the first thing that falls over under load, and it is the most commonly expected optimisation in a system design round.',
            fix: 'Add a Redis Cache on the read path and be ready to name your invalidation strategy.',
          },
  },
  {
    id: 'cache-off-read-path',
    severity: 'major',
    appliesWhen: ({ kinds }) => (kinds.get('cache')?.length || 0) >= 1 && (kinds.get('server')?.length || 0) >= 1,
    check: ({ kinds, graph }) => {
      const stranded = kinds.get('cache').filter((cache) => {
        const neighbours = [...(graph.undirected.get(String(cache.id)) || [])].map((id) =>
          kindOf(graph.byId.get(id)),
        );
        return !neighbours.includes('server');
      });
      if (!stranded.length) return null;
      return {
        title: 'Cache is not on the read path',
        detail: `${stranded
          .map(labelOf)
          .join(', ')} is present but no application server talks to it, so nothing can ever read from it.`,
        fix: 'Connect the server to the cache, and the cache (or server) to the database for misses.',
        nodeIds: stranded.map((n) => String(n.id)),
      };
    },
  },
  {
    id: 'database-exposed',
    severity: 'critical',
    appliesWhen: ({ kinds }) => (kinds.get('database')?.length || 0) >= 1 && (kinds.get('client')?.length || 0) >= 1,
    check: ({ kinds, graph }) => {
      const exposed = kinds.get('database').filter((db) => {
        const neighbours = [...(graph.undirected.get(String(db.id)) || [])].map((id) =>
          kindOf(graph.byId.get(id)),
        );
        return neighbours.includes('client');
      });
      if (!exposed.length) return null;
      return {
        title: 'Database is reachable directly from the client',
        detail: `${exposed
          .map(labelOf)
          .join(', ')} has a direct edge to the client, bypassing the application tier. That is an authorisation hole and it couples your schema to every consumer.`,
        fix: 'Route all data access through the server tier.',
        nodeIds: exposed.map((n) => String(n.id)),
      };
    },
  },
  {
    id: 'single-database-instance',
    severity: 'minor',
    appliesWhen: ({ kinds }) => (kinds.get('database')?.length || 0) === 1,
    check: ({ kinds }) => ({
      title: 'Single database instance',
      detail: `${labelOf(kinds.get('database')[0])} is unreplicated, so it is both a durability risk and a hard ceiling on read throughput.`,
      fix: 'Mention a primary with read replicas, or partitioning if writes are the bottleneck.',
      nodeIds: [String(kinds.get('database')[0].id)],
    }),
  },
  {
    id: 'no-gateway',
    severity: 'minor',
    appliesWhen: ({ kinds }) => (kinds.get('server')?.length || 0) >= 2,
    check: ({ kinds }) =>
      kinds.get('apiGateway')?.length
        ? null
        : {
            title: 'No API gateway with multiple services',
            detail:
              'With more than one service behind the edge there is nowhere consistent to put authentication, rate limiting and request routing.',
            fix: 'Add an API Gateway at the edge and describe what it owns.',
          },
  },
  {
    id: 'no-queue',
    severity: 'minor',
    appliesWhen: ({ kinds }) =>
      (kinds.get('database')?.length || 0) >= 1 && (kinds.get('server')?.length || 0) >= 1,
    check: ({ kinds }) =>
      kinds.get('queue')?.length
        ? null
        : {
            title: 'No message queue — all work is synchronous',
            detail:
              'Every request is handled inline, so a traffic spike or a slow downstream call becomes user-visible latency. There is also no retry buffer.',
            fix: 'Add a Message Queue for work that does not need to complete inside the request.',
          },
  },
  {
    id: 'queue-no-consumer',
    severity: 'major',
    appliesWhen: ({ kinds }) => (kinds.get('queue')?.length || 0) >= 1,
    check: ({ kinds, graph }) => {
      const unconsumed = kinds.get('queue').filter((queue) => {
        const id = String(queue.id);
        const producers = [...(graph.inn.get(id) || [])];
        const consumers = [...(graph.out.get(id) || [])];
        // Fall back to the undirected view when the candidate drew only one edge.
        const degree = (graph.undirected.get(id) || new Set()).size;
        return degree < 2 || producers.length === 0 || consumers.length === 0;
      });
      if (!unconsumed.length) return null;
      return {
        title: 'Queue has no producer/consumer pair',
        detail: `${unconsumed
          .map(labelOf)
          .join(', ')} is wired on one side only. Messages would either never be published or never be drained.`,
        fix: 'Connect a producer into the queue and a worker out of it.',
        nodeIds: unconsumed.map((n) => String(n.id)),
      };
    },
  },
  {
    id: 'client-cannot-reach-data',
    severity: 'major',
    appliesWhen: ({ kinds }) =>
      (kinds.get('client')?.length || 0) >= 1 && (kinds.get('database')?.length || 0) >= 1,
    check: ({ kinds, graph }) => {
      const clientIds = kinds.get('client').map((n) => n.id);
      if (reaches(graph, clientIds, (node) => kindOf(node) === 'database')) return null;
      return {
        title: 'No path from the client to the data tier',
        detail:
          'Following the edges from the client never arrives at a database. The diagram is split into disconnected islands, so the request path cannot be traced.',
        fix: 'Complete the chain: client → edge → server → data store.',
      };
    },
  },
];

/** Rules the candidate passed, phrased as credit rather than absence of blame. */
const STRENGTH_LABELS = {
  'lb-single-point-of-failure': 'Load balancer fans out to redundant servers',
  'missing-cache': 'Cache present on the read path',
  'cache-off-read-path': 'Cache correctly wired to the application tier',
  'no-load-balancer': 'Traffic is balanced rather than hitting a single instance',
  'no-queue': 'Asynchronous work is offloaded to a queue',
  'queue-no-consumer': 'Queue has both a producer and a consumer',
  'no-gateway': 'API gateway owns edge concerns',
  'database-exposed': 'Data access is confined to the server tier',
  'client-cannot-reach-data': 'Request path traces cleanly from client to data tier',
  'orphan-nodes': 'Every component is wired into the topology',
  'single-database-instance': 'Data tier is replicated or partitioned',
};

/**
 * @param {{nodes?: Array, edges?: Array}} topology raw React Flow graph
 * @returns {{score:number, findings:Array, strengths:Array<string>, stats:object, inventory:object, summary:string}}
 */
export function reviewTopology(topology) {
  const nodes = Array.isArray(topology?.nodes) ? topology.nodes : [];
  const edges = Array.isArray(topology?.edges) ? topology.edges : [];

  const graph = indexGraph(nodes, edges);
  const kinds = groupByKind(nodes);
  const context = { nodes, edges, graph, kinds };

  const findings = [];
  const strengths = [];

  for (const rule of RULES) {
    let applies = false;
    try {
      applies = rule.appliesWhen(context);
    } catch {
      applies = false;
    }
    if (!applies) continue;

    let result = null;
    try {
      result = rule.check(context);
    } catch (err) {
      // A malformed graph must never crash grading; skip the rule instead.
      console.warn(`[topology] rule "${rule.id}" skipped: ${err.message}`);
      continue;
    }

    if (result) {
      findings.push({ ruleId: rule.id, severity: rule.severity, nodeIds: [], ...result });
    } else if (STRENGTH_LABELS[rule.id]) {
      strengths.push(STRENGTH_LABELS[rule.id]);
    }
  }

  // Report the worst problems first: the UI and the LLM prompt both treat
  // findings[0] as "the thing to fix next", so ordering is load-bearing.
  findings.sort((a, b) => SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity]);

  const penalty = findings.reduce(
    (sum, f) => sum + (RULE_PENALTY_OVERRIDE[f.ruleId] ?? SEVERITY_PENALTY[f.severity] ?? 5),
    0,
  );
  // An empty canvas scores 0 rather than "100 minus two criticals".
  const score = nodes.length === 0 ? 0 : Math.max(0, Math.min(100, 100 - penalty));

  const inventory = Object.fromEntries(NODE_KINDS.map((kind) => [kind, kinds.get(kind)?.length || 0]));
  const counts = {
    critical: findings.filter((f) => f.severity === 'critical').length,
    major: findings.filter((f) => f.severity === 'major').length,
    minor: findings.filter((f) => f.severity === 'minor').length,
  };

  return {
    score,
    findings,
    strengths,
    inventory,
    stats: {
      nodeCount: nodes.length,
      edgeCount: edges.length,
      ...counts,
    },
    summary: buildSummary({ score, counts, nodes, findings }),
  };
}

function buildSummary({ score, counts, nodes, findings }) {
  if (nodes.length === 0) return 'Nothing on the canvas yet — add a client and work inward.';
  if (!findings.length) {
    return `Complete topology, ${score}/100. Every rule in the checklist passes; push on the trade-offs next.`;
  }
  const parts = [];
  if (counts.critical) parts.push(`${counts.critical} critical`);
  if (counts.major) parts.push(`${counts.major} major`);
  if (counts.minor) parts.push(`${counts.minor} minor`);
  return `${score}/100 with ${parts.join(', ')} ${counts.critical + counts.major + counts.minor === 1 ? 'issue' : 'issues'}. Highest priority: ${findings[0].title.toLowerCase()}.`;
}

/** Compact text rendering of the report, used to ground the LLM prompt. */
export function formatReportForPrompt(report) {
  const lines = [
    `Deterministic score: ${report.score}/100`,
    `Inventory: ${Object.entries(report.inventory)
      .filter(([, n]) => n > 0)
      .map(([k, n]) => `${k}=${n}`)
      .join(', ') || 'empty'}`,
    `Nodes: ${report.stats.nodeCount}, Edges: ${report.stats.edgeCount}`,
  ];
  if (report.findings.length) {
    lines.push('Confirmed defects (these are verified by graph analysis, treat as facts):');
    report.findings.forEach((f, i) => lines.push(`  ${i + 1}. [${f.severity}] ${f.title} — ${f.detail}`));
  }
  if (report.strengths.length) {
    lines.push(`Verified strengths: ${report.strengths.join('; ')}`);
  }
  return lines.join('\n');
}
