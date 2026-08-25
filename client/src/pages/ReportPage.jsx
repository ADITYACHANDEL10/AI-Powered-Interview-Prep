import { useEffect, useState } from 'react';
import { Link, useLocation, useParams } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowLeft,
  CircleAlert,
  Lightbulb,
  ShieldCheck,
  TrendingUp,
} from 'lucide-react';
import { api } from '../services/api.js';
import {
  AXIS_KEYS,
  AXIS_LABELS,
  verdict,
} from '@shared/deliveryScoring.js';
import { MetricsRadarChart } from '../components/report/MetricsRadarChart.jsx';
import { Panel, Eyebrow } from '../components/ui/Panel.jsx';
import { Button } from '../components/ui/Button.jsx';
import { StatusPill, toneForScore } from '../components/ui/StatusPill.jsx';
import { Callout } from '../components/ui/EmptyState.jsx';
import { Meter } from '../components/ui/Meter.jsx';
import { clsx } from '../components/ui/clsx.js';

/**
 * Text colours for the headline readout, keyed by tone rather than by score, so
 * the thresholds stay in shared/deliveryScoring.js and cannot drift from the
 * pills and meters elsewhere on the page.
 */
const OVERALL_COLOUR = {
  signal: 'text-signal',
  caution: 'text-caution',
  defect: 'text-defect',
  mute: 'text-chalk-faint',
};

/**
 * ReportPage — the debrief.
 *
 * The report is handed over from the interview room in router state when it has
 * just been generated; on a cold load (a shared link, a refresh) it is rebuilt
 * from the persisted session so the URL is always meaningful.
 */
export function ReportPage() {
  const { sessionId } = useParams();
  const location = useLocation();

  const [report, setReport] = useState(location.state?.report || null);
  const [session, setSession] = useState(null);
  const [loading, setLoading] = useState(!location.state?.report);
  const [error, setError] = useState(null);

  useEffect(() => {
    let cancelled = false;
    api
      .getSession(sessionId)
      .then(({ session: loaded }) => {
        if (cancelled) return;
        setSession(loaded);
        // Rebuild a report shape from persisted metrics when we arrived cold.
        if (!location.state?.report && loaded?.metrics) {
          setReport(reportFromSession(loaded));
        }
      })
      .catch((err) => !cancelled && setError(err.message))
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
  }, [sessionId, location.state]);

  if (loading) {
    return (
      <div className="space-y-4" aria-busy="true">
        <div className="h-24 animate-pulse rounded-panel bg-console-800" />
        <div className="h-80 animate-pulse rounded-panel bg-console-800" />
      </div>
    );
  }

  if (error) {
    return (
      <Callout tone="defect" icon={AlertTriangle} title="Could not load the report">
        {error}
      </Callout>
    );
  }

  if (!report) {
    return (
      <Callout tone="caution" icon={AlertTriangle} title="No report for this session">
        This session has not been completed yet. Finish the interview to generate a debrief.
      </Callout>
    );
  }

  const overall = report.overall ?? session?.metrics?.overallScore ?? null;
  const summary = report.summary || {};
  const design = report.systemDesignReview || session?.systemDesignReview || null;

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-1">
          <Link
            to="/"
            className="inline-flex items-center gap-1.5 font-display text-eyebrow uppercase tracking-[0.18em] text-chalk-faint hover:text-chalk-dim"
          >
            <ArrowLeft size={12} aria-hidden="true" />
            Dashboard
          </Link>
          <h1 className="font-display text-2xl font-bold tracking-tight text-chalk">
            {session?.roleTitle || 'Session report'}
          </h1>
          {session?.completedAt && (
            <p className="font-mono text-[0.6875rem] text-chalk-faint">
              {new Date(session.completedAt).toLocaleString()}
            </p>
          )}
        </div>

        <div className="flex items-end gap-4">
          <div className="text-right">
            <Eyebrow>Overall</Eyebrow>
            <p
              className={clsx(
                'font-mono text-readout font-semibold',
                OVERALL_COLOUR[toneForScore(overall)],
              )}
            >
              {overall == null ? '—' : Math.round(overall)}
            </p>
            {overall != null && (
              <p className="font-mono text-[0.6875rem] text-chalk-faint">{verdict(overall)}</p>
            )}
          </div>
        </div>
      </header>

      {summary.degraded && (
        <Callout tone="caution" icon={AlertTriangle} title="Written by the deterministic engine">
          No language model was reachable for this debrief, so the prose below came from the
          built-in rules engine. Every number is unaffected — they are computed the same way
          either way.
        </Callout>
      )}

      <div className="grid gap-6 lg:grid-cols-[1fr_1fr]">
        <Panel title="Performance shape">
          <MetricsRadarChart axes={report.axes} benchmarks={report.benchmarks} />
        </Panel>

        <Panel title="Axis detail">
          <div className="space-y-4">
            {AXIS_KEYS.map((key) => (
              <Meter
                key={key}
                label={AXIS_LABELS[key]}
                value={report.axes?.[key] ?? null}
                display={
                  report.axes?.[key] == null ? 'not measured' : Math.round(report.axes[key])
                }
              />
            ))}
          </div>
        </Panel>
      </div>

      {summary.feedbackSummary && (
        <Panel title="Debrief">
          <p className="max-w-3xl text-sm leading-relaxed text-chalk-dim">
            {summary.feedbackSummary}
          </p>
        </Panel>
      )}

      <div className="grid gap-6 md:grid-cols-2">
        <Panel title="Strengths">
          <ItemList
            items={summary.strengths}
            icon={ShieldCheck}
            tone="signal"
            empty="No strengths recorded for this session."
          />
        </Panel>
        <Panel title="Work on next">
          <ItemList
            items={summary.improvements}
            icon={TrendingUp}
            tone="caution"
            empty="No improvements recorded for this session."
          />
        </Panel>
      </div>

      {summary.drills?.length > 0 && (
        <Panel title="Practice drills">
          <ItemList items={summary.drills} icon={Lightbulb} tone="mute" />
        </Panel>
      )}

      {design && (
        <Panel
          title="System design"
          accessory={<StatusPill tone={toneForScore(design.score)}>{design.score}/100</StatusPill>}
        >
          <div className="space-y-3">
            <p className="text-sm leading-relaxed text-chalk-dim">{design.summary}</p>
            {design.findings?.length > 0 && (
              <ul className="space-y-2">
                {design.findings.map((finding) => (
                  <li
                    key={finding.ruleId || finding.title}
                    className="flex items-start gap-2 rounded-panel border border-console-600 bg-console-700/30 px-3 py-2"
                  >
                    <CircleAlert
                      size={13}
                      className={clsx(
                        'mt-0.5 shrink-0',
                        finding.severity === 'minor' ? 'text-caution' : 'text-defect',
                      )}
                      aria-hidden="true"
                    />
                    <div>
                      <p className="font-display text-sm font-semibold text-chalk">
                        {finding.title}
                      </p>
                      <p className="text-sm leading-relaxed text-chalk-dim">{finding.detail}</p>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </Panel>
      )}

      <div className="flex gap-2">
        <Link to="/">
          <Button variant="primary">Practise another role</Button>
        </Link>
      </div>
    </div>
  );
}

function ItemList({ items, icon: Icon, tone = 'mute', empty }) {
  if (!items || items.length === 0) {
    return <p className="text-sm text-chalk-faint">{empty || 'Nothing recorded.'}</p>;
  }
  const colour =
    tone === 'signal' ? 'text-signal' : tone === 'caution' ? 'text-caution' : 'text-chalk-faint';

  return (
    <ul className="space-y-2.5">
      {items.map((item, index) => (
        <li key={index} className="flex items-start gap-2.5 text-sm leading-relaxed text-chalk-dim">
          <Icon size={14} className={clsx('mt-0.5 shrink-0', colour)} aria-hidden="true" />
          {item}
        </li>
      ))}
    </ul>
  );
}

/**
 * Reconstruct the report shape from a persisted session.
 *
 * The completion endpoint returns a richer object than we store, so a cold load
 * rebuilds the axes from the individual metric fields rather than showing
 * nothing. Missing axes stay null — never zero — for the same reason the
 * scorer excludes them.
 */
function reportFromSession(session) {
  const m = session.metrics || {};
  return {
    axes: {
      technicalAccuracy: m.technicalScore ?? null,
      pacing: m.pacingScore ?? null,
      fillerControl: m.fillerControlScore ?? null,
      architecturalCompleteness: m.architecturalScore ?? null,
      structuralClarity: m.structuralClarityScore ?? null,
    },
    overall: m.overallScore ?? null,
    benchmarks: null,
    summary: {
      feedbackSummary: m.feedbackSummary,
      strengths: m.strengths || [],
      improvements: m.improvements || [],
    },
    systemDesignReview: session.systemDesignReview || null,
  };
}

export default ReportPage;
