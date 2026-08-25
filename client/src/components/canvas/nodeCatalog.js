import {
  Database,
  GitBranch,
  HardDrive,
  Layers,
  Monitor,
  Server,
  Split,
  Zap,
} from 'lucide-react';

/**
 * The component palette.
 *
 * `kind` values are the canonical identifiers from server/services/topologyRules.js
 * and are written into `data.kind` on every node. The grader reads that field
 * first, so the palette and the rules engine cannot drift apart — a renamed
 * label here has no effect on grading, which is the intent.
 */
export const NODE_CATALOG = [
  {
    kind: 'client',
    label: 'Client',
    icon: Monitor,
    hint: 'Browser or mobile app — where requests originate.',
    accent: '#7FB2FF',
  },
  {
    kind: 'loadBalancer',
    label: 'Load Balancer',
    icon: Split,
    hint: 'Spreads traffic across servers. Add two for redundancy.',
    accent: '#35E0C4',
  },
  {
    kind: 'apiGateway',
    label: 'API Gateway',
    icon: GitBranch,
    hint: 'Single entry point: auth, rate limiting, routing.',
    accent: '#9F8FFF',
  },
  {
    kind: 'server',
    label: 'App Server',
    icon: Server,
    hint: 'Stateless application tier. Scale horizontally.',
    accent: '#35E0C4',
  },
  {
    kind: 'database',
    label: 'Database',
    icon: Database,
    hint: 'Durable storage. Should sit behind the app tier.',
    accent: '#F2B33D',
    variants: [
      { id: 'sql', label: 'SQL' },
      { id: 'nosql', label: 'NoSQL' },
    ],
  },
  {
    kind: 'database',
    label: 'Read Replica',
    icon: HardDrive,
    hint: 'Replica for read scaling and failover.',
    accent: '#F2B33D',
    presetData: { role: 'replica' },
    paletteId: 'replica',
  },
  {
    kind: 'cache',
    label: 'Redis Cache',
    icon: Zap,
    hint: 'Absorbs repeated reads before they hit the database.',
    accent: '#FF9F5A',
  },
  {
    kind: 'queue',
    label: 'Message Queue',
    icon: Layers,
    hint: 'Decouples writes and slow work. Needs a consumer.',
    accent: '#FF4D8D',
  },
];

/** Stable palette key — `kind` alone is not unique (Database and Read Replica share it). */
export const paletteKey = (entry) => entry.paletteId || entry.kind;

const BY_KIND = NODE_CATALOG.reduce((acc, entry) => {
  if (!acc[entry.kind]) acc[entry.kind] = entry;
  return acc;
}, {});

export const catalogForKind = (kind) => BY_KIND[kind] || BY_KIND.server;

/** MIME type for the drag payload. Custom so we never read a foreign drop. */
export const DRAG_TYPE = 'application/loopback-node';

/**
 * Reference architecture used by the "Load example" button. Deliberately a
 * *good* design, so it doubles as a worked answer: redundant load balancers,
 * a gateway, three stateless servers, a cache in front of a replicated
 * database, and a queue with a real consumer.
 */
export const EXAMPLE_TOPOLOGY = {
  nodes: [
    { id: 'client-1', kind: 'client', label: 'Web Client', x: 40, y: 200 },
    { id: 'lb-1', kind: 'loadBalancer', label: 'LB (primary)', x: 260, y: 130 },
    { id: 'lb-2', kind: 'loadBalancer', label: 'LB (standby)', x: 260, y: 270 },
    { id: 'gw-1', kind: 'apiGateway', label: 'API Gateway', x: 470, y: 200 },
    { id: 'srv-1', kind: 'server', label: 'App Server 1', x: 680, y: 90 },
    { id: 'srv-2', kind: 'server', label: 'App Server 2', x: 680, y: 200 },
    { id: 'srv-3', kind: 'server', label: 'App Server 3', x: 680, y: 310 },
    { id: 'cache-1', kind: 'cache', label: 'Redis', x: 900, y: 110 },
    { id: 'db-1', kind: 'database', label: 'Postgres (primary)', x: 1110, y: 200 },
    { id: 'db-2', kind: 'database', label: 'Read Replica', x: 1110, y: 320, role: 'replica' },
    { id: 'queue-1', kind: 'queue', label: 'Kafka', x: 900, y: 330 },
    { id: 'worker-1', kind: 'server', label: 'Worker', x: 900, y: 440 },
  ],
  edges: [
    ['client-1', 'lb-1'],
    ['client-1', 'lb-2'],
    ['lb-1', 'gw-1'],
    ['lb-2', 'gw-1'],
    ['gw-1', 'srv-1'],
    ['gw-1', 'srv-2'],
    ['gw-1', 'srv-3'],
    ['srv-1', 'cache-1'],
    ['srv-2', 'cache-1'],
    ['srv-3', 'cache-1'],
    ['cache-1', 'db-1'],
    ['srv-2', 'db-1'],
    ['srv-3', 'db-1'],
    ['db-1', 'db-2'],
    ['srv-1', 'queue-1'],
    ['queue-1', 'worker-1'],
    ['worker-1', 'db-1'],
  ],
};

/** Expand the compact example into React Flow nodes/edges. */
export function buildExample() {
  return {
    nodes: EXAMPLE_TOPOLOGY.nodes.map(({ id, kind, label, x, y, role }) => ({
      id,
      type: 'architecture',
      position: { x, y },
      data: { kind, label, ...(role ? { role } : {}) },
    })),
    edges: EXAMPLE_TOPOLOGY.edges.map(([source, target]) => ({
      id: `${source}->${target}`,
      source,
      target,
    })),
  };
}
