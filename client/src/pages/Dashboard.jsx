import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  AlertTriangle,
  ClipboardPaste,
  FileText,
  History,
  Mic,
  Network,
  Upload,
} from 'lucide-react';
import { api } from '../services/api.js';
import { Panel, Eyebrow } from '../components/ui/Panel.jsx';
import { Button } from '../components/ui/Button.jsx';
import { StatusPill, toneForScore } from '../components/ui/StatusPill.jsx';
import { EmptyState, Callout } from '../components/ui/EmptyState.jsx';
import { clsx } from '../components/ui/clsx.js';

/**
 * Dashboard — pick a role, then start an interview or a design exercise.
 *
 * A job description is the input that makes the whole session specific: the
 * question set, the expected signals used for technical scoring, and the
 * benchmark overlay on the report all come from it.
 */
export function Dashboard() {
  const navigate = useNavigate();
  const [jds, setJds] = useState([]);
  const [sessions, setSessions] = useState([]);
  const [selectedId, setSelectedId] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [starting, setStarting] = useState(null);

  const load = useCallback(async () => {
    try {
      setLoading(true);
      const [jdData, sessionData] = await Promise.all([
        api.listJobDescriptions(),
        api.listSessions().catch(() => ({ sessions: [] })),
      ]);
      const list = jdData.jobDescriptions || [];
      setJds(list);
      setSessions(sessionData.sessions || []);
      setSelectedId((current) => current ?? list[0]?._id ?? list[0]?.id ?? null);
      setError(null);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const selected = jds.find((jd) => (jd._id || jd.id) === selectedId) || null;

  const begin = async (mode) => {
    try {
      setStarting(mode);
      setError(null);
      const { session } = await api.createSession({
        jobDescriptionId: selectedId,
        roleTitle: selected?.roleTitle,
        mode,
      });
      const id = session._id || session.id;
      navigate(mode === 'system-design' ? `/system-design/${id}` : `/interview/${id}`, {
        state: { jobDescriptionId: selectedId },
      });
    } catch (err) {
      setError(err.message);
      setStarting(null);
    }
  };

  return (
    <div className="space-y-6">
      <header className="space-y-1">
        <Eyebrow>Interview preparation</Eyebrow>
        <h1 className="font-display text-2xl font-bold tracking-tight text-chalk">
          Choose a role to practise against
        </h1>
        <p className="max-w-2xl text-sm leading-relaxed text-chalk-dim">
          Questions, expected answer signals and benchmark scores are all derived from the job
          description, so the session is graded against that role rather than against generic
          advice.
        </p>
      </header>

      {error && (
        <Callout tone="defect" icon={AlertTriangle} title="Something went wrong">
          {error}
        </Callout>
      )}

      <div className="grid gap-6 lg:grid-cols-[1.15fr_1fr]">
        <div className="space-y-6">
          <Panel title="Roles" bodyClassName="p-3">
            {loading ? (
              <ul className="space-y-2" aria-busy="true">
                {[0, 1].map((i) => (
                  <li key={i} className="h-[86px] animate-pulse rounded-panel bg-console-700/60" />
                ))}
              </ul>
            ) : jds.length === 0 ? (
              <EmptyState
                icon={FileText}
                title="No roles yet"
                description="Upload a job description PDF or paste the text to generate a tailored question set."
              />
            ) : (
              <ul className="space-y-2">
                {jds.map((jd) => {
                  const id = jd._id || jd.id;
                  const active = id === selectedId;
                  return (
                    <li key={id}>
                      <button
                        type="button"
                        onClick={() => setSelectedId(id)}
                        aria-pressed={active}
                        className={clsx(
                          'w-full rounded-panel border px-3.5 py-3 text-left transition-colors',
                          active
                            ? 'border-signal/60 bg-signal/[0.07]'
                            : 'border-console-600 bg-console-700/30 hover:border-console-500',
                        )}
                      >
                        <div className="flex items-start justify-between gap-3">
                          <div className="min-w-0">
                            <p className="font-display text-base font-semibold text-chalk">
                              {jd.roleTitle}
                            </p>
                            <p className="truncate text-sm text-chalk-dim">
                              {jd.company || 'Unspecified company'}
                            </p>
                          </div>
                          <StatusPill tone={active ? 'signal' : 'mute'}>
                            {jd.seniority || 'mid'}
                          </StatusPill>
                        </div>
                        {jd.skills?.length > 0 && (
                          <ul className="mt-2.5 flex flex-wrap gap-1.5">
                            {jd.skills.slice(0, 7).map((skill) => (
                              <li
                                key={skill}
                                className="rounded-panel border border-console-600 px-1.5 py-0.5 font-mono text-[0.625rem] text-chalk-faint"
                              >
                                {skill}
                              </li>
                            ))}
                            {jd.skills.length > 7 && (
                              <li className="px-1 py-0.5 font-mono text-[0.625rem] text-chalk-faint">
                                +{jd.skills.length - 7}
                              </li>
                            )}
                          </ul>
                        )}
                        <p className="mt-2 font-mono text-[0.625rem] text-chalk-faint">
                          {jd.questions?.length || 0} questions prepared
                        </p>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </Panel>

          <div className="grid gap-3 sm:grid-cols-2">
            <Button
              variant="primary"
              icon={Mic}
              busy={starting === 'technical'}
              disabled={!selectedId || Boolean(starting)}
              onClick={() => begin('technical')}
              className="!py-3"
            >
              Start interview
            </Button>
            <Button
              icon={Network}
              busy={starting === 'system-design'}
              disabled={Boolean(starting)}
              onClick={() => begin('system-design')}
              className="!py-3"
            >
              System design
            </Button>
          </div>
        </div>

        <div className="space-y-6">
          <UploadPanel onUploaded={load} />
          <RecentSessions sessions={sessions} />
        </div>
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Upload                                                                     */
/* -------------------------------------------------------------------------- */

function UploadPanel({ onUploaded }) {
  const [tab, setTab] = useState('paste');
  const [text, setText] = useState('');
  const [roleTitle, setRoleTitle] = useState('');
  const [company, setCompany] = useState('');
  const [file, setFile] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [dragging, setDragging] = useState(false);
  const inputRef = useRef(null);

  const submit = async (event) => {
    event.preventDefault();
    setError(null);

    if (tab === 'file' && !file) return setError('Choose a PDF first.');
    if (tab === 'paste' && text.trim().length < 40) {
      return setError('Paste a bit more of the description — at least a couple of sentences.');
    }

    try {
      setBusy(true);
      await api.uploadJobDescription({
        file: tab === 'file' ? file : undefined,
        text: tab === 'paste' ? text : undefined,
        roleTitle: roleTitle.trim() || undefined,
        company: company.trim() || undefined,
      });
      setText('');
      setFile(null);
      setRoleTitle('');
      setCompany('');
      if (inputRef.current) inputRef.current.value = '';
      await onUploaded();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const takeFile = (candidate) => {
    if (!candidate) return;
    if (candidate.type !== 'application/pdf' && !candidate.name.toLowerCase().endsWith('.pdf')) {
      setError('Only PDF files are supported.');
      return;
    }
    setError(null);
    setFile(candidate);
  };

  const fieldClass =
    'w-full rounded-panel border border-console-600 bg-console-900 px-3 py-2 text-sm text-chalk placeholder:text-chalk-faint focus:border-signal/60';

  return (
    <Panel title="Add a role">
      <form onSubmit={submit} className="space-y-3">
        <div className="flex gap-1 rounded-panel border border-console-600 p-1">
          {[
            { id: 'paste', label: 'Paste text', icon: ClipboardPaste },
            { id: 'file', label: 'Upload PDF', icon: Upload },
          ].map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              type="button"
              onClick={() => setTab(id)}
              aria-pressed={tab === id}
              className={clsx(
                'flex flex-1 items-center justify-center gap-1.5 rounded-panel px-2 py-1.5 font-display text-xs font-semibold uppercase tracking-[0.06em] transition-colors',
                tab === id ? 'bg-signal/10 text-signal' : 'text-chalk-faint hover:text-chalk-dim',
              )}
            >
              <Icon size={13} aria-hidden="true" />
              {label}
            </button>
          ))}
        </div>

        {tab === 'paste' ? (
          <textarea
            value={text}
            onChange={(e) => setText(e.target.value)}
            rows={7}
            placeholder="Paste the job description here — responsibilities, requirements, the lot."
            className={clsx(fieldClass, 'resize-y leading-relaxed')}
          />
        ) : (
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragging(false);
              takeFile(e.dataTransfer.files?.[0]);
            }}
            className={clsx(
              'rounded-panel border border-dashed px-4 py-8 text-center transition-colors',
              dragging ? 'border-signal bg-signal/[0.06]' : 'border-console-600',
            )}
          >
            <Upload size={20} className="mx-auto mb-2 text-chalk-faint" aria-hidden="true" />
            <p className="text-sm text-chalk-dim">
              {file ? file.name : 'Drop a PDF here, or'}{' '}
              {!file && (
                <button
                  type="button"
                  onClick={() => inputRef.current?.click()}
                  className="text-signal underline underline-offset-2"
                >
                  browse
                </button>
              )}
            </p>
            {file && (
              <button
                type="button"
                onClick={() => {
                  setFile(null);
                  if (inputRef.current) inputRef.current.value = '';
                }}
                className="mt-1 font-mono text-[0.6875rem] text-chalk-faint underline"
              >
                remove
              </button>
            )}
            <input
              ref={inputRef}
              type="file"
              accept="application/pdf,.pdf"
              onChange={(e) => takeFile(e.target.files?.[0])}
              className="hidden"
            />
          </div>
        )}

        <div className="grid grid-cols-2 gap-2">
          <input
            value={roleTitle}
            onChange={(e) => setRoleTitle(e.target.value)}
            placeholder="Role title (optional)"
            className={fieldClass}
          />
          <input
            value={company}
            onChange={(e) => setCompany(e.target.value)}
            placeholder="Company (optional)"
            className={fieldClass}
          />
        </div>

        {error && (
          <Callout tone="defect" icon={AlertTriangle}>
            {error}
          </Callout>
        )}

        <Button type="submit" variant="primary" busy={busy} className="w-full">
          {busy ? 'Analysing' : 'Analyse description'}
        </Button>
      </form>
    </Panel>
  );
}

/* -------------------------------------------------------------------------- */
/* Recent sessions                                                            */
/* -------------------------------------------------------------------------- */

function RecentSessions({ sessions }) {
  const navigate = useNavigate();
  const completed = sessions.filter((s) => s.status === 'completed');

  return (
    <Panel title="Recent sessions" bodyClassName="p-3">
      {completed.length === 0 ? (
        <EmptyState
          icon={History}
          title="No completed sessions"
          description="Finish an interview and its report will be listed here."
        />
      ) : (
        <ul className="space-y-2">
          {completed.slice(0, 6).map((session) => {
            const id = session._id || session.id;
            const score = session.metrics?.overallScore;
            return (
              <li key={id}>
                <button
                  type="button"
                  onClick={() => navigate(`/report/${id}`)}
                  className="flex w-full items-center justify-between gap-3 rounded-panel border border-console-600 bg-console-700/30 px-3 py-2.5 text-left transition-colors hover:border-console-500"
                >
                  <div className="min-w-0">
                    <p className="truncate font-display text-sm font-semibold text-chalk">
                      {session.roleTitle}
                    </p>
                    <p className="font-mono text-[0.625rem] text-chalk-faint">
                      {session.completedAt
                        ? new Date(session.completedAt).toLocaleString()
                        : 'completed'}
                    </p>
                  </div>
                  <StatusPill tone={toneForScore(score)}>
                    {score == null ? '—' : `${Math.round(score)}`}
                  </StatusPill>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </Panel>
  );
}

export default Dashboard;
