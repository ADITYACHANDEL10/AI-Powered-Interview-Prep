import { useCallback, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import {
  AlertTriangle,
  CheckCircle2,
  CircleAlert,
  Gauge,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import { api } from '../services/api.js';
import { SystemDesignCanvas } from '../components/canvas/SystemDesignCanvas.jsx';
import { Panel, Eyebrow } from '../components/ui/Panel.jsx';
import { Button } from '../components/ui/Button.jsx';
import { StatusPill, toneForScore } from '../components/ui/StatusPill.jsx';
import { Callout, EmptyState } from '../components/ui/EmptyState.jsx';
import { clsx } from '../components/ui/clsx.js';

/**
 * SystemDesignRoom — draw an architecture, have it graded.
 *
 * Grading is deterministic on the server: a rules engine walks the graph and
 * reports what is missing or wired wrongly. An LLM, when configured, only adds
 * prose on top of those verified findings — it is never the thing deciding
 * whether your cache is connected.
 */
export function SystemDesignRoom() {
  const { sessionId } = useParams();
  const navigate = useNavigate();

  const [graph, setGraph] = useState({ nodes: [], edges: [] });
  const [review, setReview] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [engine, setEngine] = useState(null);

  // Identity-stable so the canvas effect doesn't re-fire every render.
  const onGraphChange = useCallback((next) => {
    setGraph(next);
    // A stale grade next to an edited diagram is worse than no grade.
    setReview(null);
  }, []);

  const evaluate = async () => {
    if (graph.nodes.length === 0) {
      setError('Add a few components before asking for a review.');
      return;
    }
    try {
      setBusy(true);
      setError(null);
      const data = await api.evaluateCanvas({
        topology: graph,
        sessionId: sessionId || undefined,
      });
      setReview(data.review);
      setEngine({ name: data.engine, degraded: data.degraded });
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const flaggedNodeIds = review?.findings?.flatMap((f) => f.nodeIds || []) || [];

  return (
    <div className="space-y-4">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <Eyebrow>System design</Eyebrow>
          <h1 className="font-display text-xl font-bold text-chalk">
            Draw the architecture, get it graded
          </h1>
          <p className="mt-1 max-w-2xl text-sm leading-relaxed text-chalk-dim">
            Every finding below comes from walking the graph you drew — the connections are
            what is being checked, not a description of them.
          </p>
        </div>
        <div className="flex items-center gap-2">
          {engine?.degraded && <StatusPill tone="caution">fallback engine</StatusPill>}
          <Button variant="primary" icon={Gauge} onClick={evaluate} busy={busy}>
            Review design
          </Button>
          {sessionId && (
            <Button icon={CheckCircle2} onClick={() => navigate(`/report/${sessionId}`)}>
              Report
            </Button>
          )}
        </div>
      </header>

      {error && (
        <Callout tone="defect" icon={AlertTriangle}>
          {error}
        </Callout>
      )}

      <div className="grid gap-4 xl:grid-cols-[1fr_360px]">
        <div className="h-[62vh] min-h-[460px]">
          <SystemDesignCanvas onGraphChange={onGraphChange} flaggedNodeIds={flaggedNodeIds} />
        </div>

        <div className="space-y-4">
          <Panel
            title="Review"
            accessory={
              review ? (
                <StatusPill tone={toneForScore(review.score)}>{review.score}/100</StatusPill>
              ) : (
                <StatusPill tone="mute">not run</StatusPill>
              )
            }
          >
            {!review ? (
              <EmptyState
                icon={Sparkles}
                title="No review yet"
                description={
                  graph.nodes.length === 0
                    ? 'Drag components onto the canvas and connect them, then press Review design.'
                    : `${graph.nodes.length} components and ${graph.edges.length} connections ready to grade.`
                }
              />
            ) : (
              <ReviewBody review={review} />
            )}
          </Panel>

          <Panel title="Inventory">
            <InventoryList graph={graph} />
          </Panel>
        </div>
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */

const SEVERITY_META = {
  critical: { tone: 'defect', label: 'critical' },
  major: { tone: 'defect', label: 'major' },
  minor: { tone: 'caution', label: 'minor' },
};

function ReviewBody({ review }) {
  return (
    <div className="space-y-4">
      <p className="text-sm leading-relaxed text-chalk-dim">{review.summary}</p>

      {review.narrative && (
        <p className="border-l-2 border-console-600 pl-3 text-sm leading-relaxed text-chalk-dim">
          {review.narrative}
        </p>
      )}

      {review.findings?.length > 0 && (
        <div className="space-y-2">
          <Eyebrow>Findings</Eyebrow>
          <ul className="space-y-2">
            {review.findings.map((finding) => {
              const meta = SEVERITY_META[finding.severity] || SEVERITY_META.minor;
              return (
                <li
                  key={finding.ruleId || finding.title}
                  className={clsx(
                    'rounded-panel border px-3 py-2.5',
                    meta.tone === 'defect'
                      ? 'border-defect/30 bg-defect/[0.06]'
                      : 'border-caution/30 bg-caution/[0.06]',
                  )}
                >
                  <div className="flex items-start gap-2">
                    <CircleAlert
                      size={14}
                      className={clsx(
                        'mt-0.5 shrink-0',
                        meta.tone === 'defect' ? 'text-defect' : 'text-caution',
                      )}
                      aria-hidden="true"
                    />
                    <div className="min-w-0 space-y-1">
                      <p className="font-display text-sm font-semibold text-chalk">
                        {finding.title}
                      </p>
                      <p className="text-sm leading-relaxed text-chalk-dim">{finding.detail}</p>
                      {finding.fix && (
                        <p className="font-mono text-[0.6875rem] leading-relaxed text-chalk-faint">
                          fix: {finding.fix}
                        </p>
                      )}
                    </div>
                    <span
                      className={clsx(
                        'ml-auto shrink-0 font-mono text-[0.625rem] uppercase',
                        meta.tone === 'defect' ? 'text-defect' : 'text-caution',
                      )}
                    >
                      {meta.label}
                    </span>
                  </div>
                </li>
              );
            })}
          </ul>
        </div>
      )}

      {review.strengths?.length > 0 && (
        <div className="space-y-2 border-t border-console-600 pt-3">
          <Eyebrow>Holding up</Eyebrow>
          <ul className="space-y-1.5">
            {review.strengths.map((strength) => (
              <li key={strength} className="flex items-start gap-2 text-sm text-chalk-dim">
                <ShieldCheck size={13} className="mt-0.5 shrink-0 text-signal" aria-hidden="true" />
                {strength}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

const KIND_LABELS = {
  client: 'Clients',
  loadBalancer: 'Load balancers',
  apiGateway: 'API gateways',
  server: 'App servers',
  database: 'Databases',
  cache: 'Caches',
  queue: 'Queues',
};

function InventoryList({ graph }) {
  const counts = graph.nodes.reduce((acc, node) => {
    const kind = node.data?.kind || node.type;
    acc[kind] = (acc[kind] || 0) + 1;
    return acc;
  }, {});

  const rows = Object.entries(KIND_LABELS);

  return (
    <div className="space-y-2">
      <ul className="space-y-1.5">
        {rows.map(([kind, label]) => (
          <li key={kind} className="flex items-center justify-between gap-3">
            <span
              className={clsx(
                'text-sm',
                counts[kind] ? 'text-chalk-dim' : 'text-chalk-faint',
              )}
            >
              {label}
            </span>
            <span
              className={clsx(
                'font-mono text-sm',
                counts[kind] ? 'text-chalk' : 'text-chalk-faint',
              )}
            >
              {counts[kind] || 0}
            </span>
          </li>
        ))}
      </ul>
      <p className="border-t border-console-600 pt-2 font-mono text-[0.6875rem] text-chalk-faint">
        {graph.edges.length} connection{graph.edges.length === 1 ? '' : 's'}
      </p>
    </div>
  );
}

export default SystemDesignRoom;
