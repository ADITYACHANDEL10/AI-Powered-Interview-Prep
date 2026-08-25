import { useCallback, useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router-dom';
import {
  AlertTriangle,
  CheckCircle2,
  Mic,
  MicOff,
  Send,
  Square,
  Keyboard,
} from 'lucide-react';
import { api } from '../services/api.js';
import { connectSocket, getSocket } from '../services/socket.js';
import { useAudioAnalyzer } from '../hooks/useAudioAnalyzer.js';
import { useSpeechToText } from '../hooks/useSpeechToText.js';
import { Panel, Eyebrow } from '../components/ui/Panel.jsx';
import { Button } from '../components/ui/Button.jsx';
import { StatusPill } from '../components/ui/StatusPill.jsx';
import { Callout } from '../components/ui/EmptyState.jsx';
import { SignalRibbon } from '../components/interview/SignalRibbon.jsx';
import { DeliveryMeters } from '../components/interview/DeliveryMeters.jsx';
import { clsx } from '../components/ui/clsx.js';

/**
 * InterviewRoom — the live session.
 *
 * The client owns the microphone, the transcription and the delivery metrics;
 * the server owns the conversation and decides what to ask next. Only text and
 * a small metrics object cross the socket, which is why this scales with
 * browsers rather than with server CPU.
 */
export function InterviewRoom() {
  const { sessionId } = useParams();
  const navigate = useNavigate();
  const location = useLocation();

  const audio = useAudioAnalyzer();
  const speech = useSpeechToText();

  const [turns, setTurns] = useState([]);
  const [thinking, setThinking] = useState(false);
  const [connected, setConnected] = useState(false);
  const [error, setError] = useState(null);
  const [engine, setEngine] = useState(null);
  const [questionsRemaining, setQuestionsRemaining] = useState(null);
  const [finished, setFinished] = useState(false);
  const [completing, setCompleting] = useState(false);
  const [typed, setTyped] = useState('');
  const [typedMode, setTypedMode] = useState(false);
  const [jobDescription, setJobDescription] = useState(null);

  /* Auto-enable typed mode when speech recognition is unsupported. */
  useEffect(() => {
    if (!speech.isSupported) setTypedMode(true);
  }, [speech.isSupported]);

  const transcriptRef = useRef(null);
  /** Accumulates delivery across the whole session, not just the last answer. */
  const totalsRef = useRef({ words: 0, fillers: 0, fillerMap: {}, wpmSum: 0, answers: 0, speakingMs: 0 });
  /** Track speaking intervals for the current answer. */
  const speakingTimerRef = useRef({ start: null, accumulated: 0 });

  const jobDescriptionId =
    location.state?.jobDescriptionId || jobDescription?._id || jobDescription?.id || null;

  /* ----------------------------- session bootstrap ---------------------- */

  useEffect(() => {
    if (!sessionId) return;
    let cancelled = false;
    api
      .getSession(sessionId)
      .then(({ session }) => {
        if (cancelled) return;
        setTurns(session.transcriptTimeline || []);
        if (session.status === 'completed') setFinished(true);
        if (session.jobDescriptionId) {
          api
            .getJobDescription(session.jobDescriptionId)
            .then(({ jobDescription: jd }) => !cancelled && setJobDescription(jd))
            .catch(() => {});
        }
      })
      .catch((err) => !cancelled && setError(err.message));
    return () => {
      cancelled = true;
    };
  }, [sessionId]);

  /* -------------------------------- socket ------------------------------ */

  useEffect(() => {
    if (!sessionId) return undefined;
    const socket = connectSocket();

    const onConnect = () => {
      setConnected(true);
      socket.emit('interview:join', { sessionId, jobDescriptionId }, (ack) => {
        if (ack?.ok) setQuestionsRemaining(ack.state?.questionsRemaining ?? null);
      });
    };
    const onDisconnect = () => setConnected(false);

    const onAiTurn = (turn) => {
      setThinking(false);
      setEngine({ name: turn.engine, degraded: turn.degraded });
      setQuestionsRemaining(turn.questionsRemaining);
      setTurns((current) => [
        ...current,
        {
          sender: 'ai',
          text: turn.text,
          timestamp: new Date().toISOString(),
          meta: {
            kind: turn.kind,
            isFollowUp: turn.isFollowUp,
            coveredSignals: turn.coveredSignals,
            missedSignals: turn.missedSignals,
          },
        },
      ]);
      if (turn.terminal) setFinished(true);
    };

    const onState = (state) => {
      if (typeof state.thinking === 'boolean') setThinking(state.thinking);
      if (typeof state.questionsRemaining === 'number') {
        setQuestionsRemaining(state.questionsRemaining);
      }
    };

    const onError = (payload) => {
      setThinking(false);
      setError(payload?.message || 'The interview engine hit a problem.');
    };

    socket.on('connect', onConnect);
    socket.on('disconnect', onDisconnect);
    socket.on('interview:ai_turn', onAiTurn);
    socket.on('interview:state', onState);
    socket.on('interview:error', onError);
    if (socket.connected) onConnect();

    return () => {
      socket.off('connect', onConnect);
      socket.off('disconnect', onDisconnect);
      socket.off('interview:ai_turn', onAiTurn);
      socket.off('interview:state', onState);
      socket.off('interview:error', onError);
      socket.emit('interview:leave');
    };
  }, [sessionId, jobDescriptionId]);

  /* --------------------------- stream live metrics ---------------------- */

  // Throttled to ~4/s. The hooks update far more often, but the server only
  // mirrors this for observers — flooding the socket would buy nothing.
  useEffect(() => {
    if (!speech.isListening || !sessionId) return undefined;
    const socket = getSocket();
    const timer = setInterval(() => {
      socket.emit('candidate_speaking', {
        interim: speech.interimTranscript,
        transcript: speech.transcript,
        isFinal: false,
        metrics: {
          wpm: speech.wpm,
          fillerCount: speech.fillerCount,
          pitchVariance: audio.pitchVariance,
          pitchLabel: audio.pitchLabel,
        },
      });
    }, 250);
    return () => clearInterval(timer);
  }, [
    speech.isListening,
    speech.interimTranscript,
    speech.transcript,
    speech.wpm,
    speech.fillerCount,
    audio.pitchVariance,
    audio.pitchLabel,
    sessionId,
  ]);

  useEffect(() => {
    transcriptRef.current?.scrollTo({
      top: transcriptRef.current.scrollHeight,
      behavior: 'smooth',
    });
  }, [turns, thinking]);

  /* Track speaking time for the current answer using audio.isSpeaking. */
  useEffect(() => {
    if (!audio.isActive) return;
    const timer = speakingTimerRef.current;
    if (audio.isSpeaking) {
      if (!timer.start) timer.start = Date.now();
    } else if (timer.start) {
      timer.accumulated += Date.now() - timer.start;
      timer.start = null;
    }
  }, [audio.isSpeaking, audio.isActive]);

  /* -------------------------------- actions ----------------------------- */

  const startAnswering = async () => {
    setError(null);
    const micOk = await audio.start();
    if (!micOk && audio.error) {
      // Speech recognition can still work without our analyser, so continue.
      setError(audio.error);
    }
    speech.reset();
    audio.reset();
    speech.startListening();
  };

  const stopAnswering = () => {
    speech.stopListening();
    audio.stop();
  };

  const submitAnswer = useCallback(() => {
    const snapshot = speech.getSnapshot();
    const audioSnapshot = audio.getSnapshot();
    const answer = (typedMode ? typed : snapshot.transcript).trim();

    if (!answer) {
      setError('Nothing to send yet — say something, or type your answer.');
      return;
    }

    const wordCount = typedMode
      ? answer.split(/\s+/).filter(Boolean).length
      : snapshot.wordCount;

    // Accumulate session totals so the final report reflects the whole
    // interview rather than only the last answer.
    const totals = totalsRef.current;
    totals.words += wordCount;
    totals.fillers += snapshot.fillerCount;
    totals.answers += 1;
    if (snapshot.wpm > 0) totals.wpmSum += snapshot.wpm;
    for (const [word, count] of Object.entries(snapshot.fillerWordsMap || {})) {
      totals.fillerMap[word] = (totals.fillerMap[word] || 0) + count;
    }

    const timer = speakingTimerRef.current;
    if (timer.start) {
      timer.accumulated += Date.now() - timer.start;
      timer.start = null;
    }
    const answerSpeakingMs = timer.accumulated;
    totals.speakingMs += answerSpeakingMs;
    timer.accumulated = 0;

    const metrics = {
      wpm: snapshot.wpm,
      fillerCount: snapshot.fillerCount,
      pitchVariance: audioSnapshot.pitchVariance,
      pitchLabel: audioSnapshot.pitchLabel,
      durationMs: answerSpeakingMs,
    };

    setTurns((current) => [
      ...current,
      {
        sender: 'candidate',
        text: answer,
        timestamp: new Date().toISOString(),
        delivery: metrics,
      },
    ]);
    setThinking(true);
    setError(null);

    getSocket().emit('trigger_ai_response', { transcript: answer, metrics }, (ack) => {
      if (!ack?.ok && ack?.error !== 'busy') {
        setThinking(false);
        setError('The interviewer could not respond. Your transcript is safe — try again.');
      }
    });

    stopAnswering();
    speech.reset();
    setTyped('');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [speech, audio, typed, typedMode]);

  const finish = async () => {
    try {
      setCompleting(true);
      stopAnswering();
      const totals = totalsRef.current;
      const { report } = await api.completeSession(sessionId, {
        metrics: {
          wpm: totals.answers ? Math.round(totals.wpmSum / totals.answers) : null,
          fillerWordCount: totals.fillers,
          fillerWordsMap: totals.fillerMap,
          pitchVariance: audio.pitchVariance,
          pitchLabel: audio.pitchLabel,
          topFillers: Object.entries(totals.fillerMap)
            .sort((a, b) => b[1] - a[1])
            .slice(0, 3)
            .map(([word, count]) => `${word} (${count})`),
          speakingSeconds: Math.round(totals.speakingMs / 1000),
        },
        expectedSignals: allExpectedSignals(jobDescription),
        benchmarks: jobDescription?.benchmarks || null,
      });
      navigate(`/report/${sessionId}`, { state: { report } });
    } catch (err) {
      setError(err.message);
      setCompleting(false);
    }
  };

  /* --------------------------------- render ----------------------------- */

  if (!sessionId) {
    return (
      <Callout tone="caution" icon={AlertTriangle} title="No session">
        Start an interview from the dashboard so the questions match a role.
      </Callout>
    );
  }

  const speechUnsupported = !speech.isSupported;
  const liveText = speech.transcript
    ? `${speech.transcript} ${speech.interimTranscript}`
    : speech.interimTranscript;

  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_320px]">
      <div className="space-y-4">
        <header className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <Eyebrow>Live interview</Eyebrow>
            <h1 className="font-display text-xl font-bold text-chalk">
              {jobDescription?.roleTitle || 'Practice interview'}
            </h1>
          </div>
          <div className="flex items-center gap-2">
            <StatusPill tone={connected ? 'signal' : 'defect'} live={connected}>
              {connected ? 'connected' : 'offline'}
            </StatusPill>
            {questionsRemaining != null && (
              <StatusPill tone="mute">{questionsRemaining} left</StatusPill>
            )}
            {engine?.degraded && <StatusPill tone="caution">fallback engine</StatusPill>}
          </div>
        </header>

        {speechUnsupported && (
          <Callout tone="caution" icon={AlertTriangle} title="Speech recognition unavailable">
            This browser has no Web Speech API. Chrome or Edge on desktop will transcribe
            automatically — meanwhile you can type your answers and everything except the
            spoken-delivery metrics still works.
          </Callout>
        )}

        {error && (
          <Callout tone="defect" icon={AlertTriangle}>
            {error}
          </Callout>
        )}

        <Panel
          title="Transcript"
          accessory={
            thinking ? <StatusPill tone="caution" live>thinking</StatusPill> : null
          }
          bodyClassName="p-0"
        >
          <div ref={transcriptRef} className="max-h-[46vh] space-y-3 overflow-y-auto p-4">
            {turns.length === 0 && !thinking && (
              <p className="py-8 text-center text-sm text-chalk-faint">
                Press “Start answering” and introduce yourself — the interviewer opens once you
                send your first turn.
              </p>
            )}
            {turns.map((turn, index) => (
              <TurnBubble key={`${turn.timestamp}-${index}`} turn={turn} />
            ))}
            {thinking && (
              <div className="flex items-center gap-2 text-chalk-faint">
                <span className="flex gap-1" aria-hidden="true">
                  {[0, 1, 2].map((i) => (
                    <span
                      key={i}
                      className="h-1.5 w-1.5 animate-pulse-live rounded-full bg-signal"
                      style={{ animationDelay: `${i * 140}ms` }}
                    />
                  ))}
                </span>
                <span className="font-mono text-xs">interviewer is responding</span>
              </div>
            )}
          </div>
        </Panel>

        <Panel
          title={typedMode ? 'Your answer' : 'Your voice'}
          accessory={
            <button
              type="button"
              onClick={() => setTypedMode((v) => !v)}
              className="flex items-center gap-1.5 font-display text-eyebrow uppercase tracking-[0.18em] text-chalk-faint hover:text-chalk-dim"
            >
              <Keyboard size={13} aria-hidden="true" />
              {typedMode ? 'use microphone' : 'type instead'}
            </button>
          }
        >
          {typedMode ? (
            <textarea
              value={typed}
              onChange={(e) => setTyped(e.target.value)}
              rows={4}
              placeholder="Type your answer…"
              className="w-full resize-y rounded-panel border border-console-600 bg-console-900 px-3 py-2 text-sm leading-relaxed text-chalk placeholder:text-chalk-faint focus:border-signal/60"
            />
          ) : (
            <div className="space-y-3">
              <SignalRibbon
                spectrum={audio.spectrum}
                isActive={audio.isActive}
                isSpeaking={audio.isSpeaking}
              />
              <div className="min-h-[64px] rounded-panel border border-console-600 bg-console-900 px-3 py-2.5">
                {liveText ? (
                  <p className="text-sm leading-relaxed text-chalk">
                    {speech.transcript}
                    {speech.interimTranscript && (
                      <span className="text-chalk-faint"> {speech.interimTranscript}</span>
                    )}
                  </p>
                ) : (
                  <p className="text-sm text-chalk-faint">
                    {speech.isListening ? 'Listening…' : 'Not recording.'}
                  </p>
                )}
              </div>
            </div>
          )}

          <div className="mt-3 flex flex-wrap gap-2">
            {!typedMode &&
              (speech.isListening ? (
                <Button icon={Square} variant="danger" onClick={stopAnswering}>
                  Stop
                </Button>
              ) : (
                <Button
                  icon={speechUnsupported ? MicOff : Mic}
                  variant="primary"
                  onClick={startAnswering}
                  disabled={finished || speechUnsupported}
                >
                  Start answering
                </Button>
              ))}
            <Button
              icon={Send}
              variant="primary"
              onClick={submitAnswer}
              disabled={thinking || finished}
              busy={thinking}
            >
              Send answer
            </Button>
            <Button
              icon={CheckCircle2}
              onClick={finish}
              busy={completing}
              disabled={turns.length === 0}
              className="ml-auto"
            >
              End &amp; get report
            </Button>
          </div>
        </Panel>
      </div>

      <aside className="space-y-4">
        <Panel title="Live delivery">
          <DeliveryMeters
            wpm={speech.wpm}
            fillerCount={speech.fillerCount}
            wordCount={speech.wordCount}
            pitchVariance={audio.pitchVariance}
            fillerWordsMap={speech.fillerWordsMap}
          />
        </Panel>

        <Panel title="How this is measured">
          <ul className="space-y-2.5 text-sm leading-relaxed text-chalk-dim">
            <li>
              <span className="text-chalk">Pace</span> counts finalised words against elapsed
              speaking time. 130–160 wpm is the target band.
            </li>
            <li>
              <span className="text-chalk">Fillers</span> are matched in context, so “tools like
              Redis” is not counted but “it was, like, fine” is.
            </li>
            <li>
              <span className="text-chalk">Pitch</span> is measured in semitones from your own
              median, so the target is the same whatever your natural range.
            </li>
          </ul>
        </Panel>
      </aside>
    </div>
  );
}

/* -------------------------------------------------------------------------- */

function TurnBubble({ turn }) {
  const isAi = turn.sender === 'ai';
  return (
    <div className={clsx('flex animate-sweep-in', isAi ? 'justify-start' : 'justify-end')}>
      <div
        className={clsx(
          'max-w-[85%] rounded-panel border px-3.5 py-2.5',
          isAi ? 'border-console-600 bg-console-700/50' : 'border-signal/30 bg-signal/[0.07]',
        )}
      >
        <div className="mb-1 flex items-center gap-2">
          <span className="font-display text-eyebrow uppercase tracking-[0.18em] text-chalk-faint">
            {isAi ? 'Interviewer' : 'You'}
          </span>
          {turn.meta?.isFollowUp && (
            <span className="font-mono text-[0.625rem] text-caution">follow-up</span>
          )}
        </div>
        <p className="whitespace-pre-wrap text-sm leading-relaxed text-chalk">{turn.text}</p>
        {turn.delivery?.wpm > 0 && (
          <p className="mt-1.5 font-mono text-[0.625rem] text-chalk-faint">
            {Math.round(turn.delivery.wpm)} wpm
            {turn.delivery.fillerCount != null && ` · ${turn.delivery.fillerCount} fillers`}
            {turn.delivery.pitchLabel && ` · ${turn.delivery.pitchLabel.toLowerCase()}`}
          </p>
        )}
      </div>
    </div>
  );
}

/** Flatten every question's expected signals for end-of-session scoring. */
function allExpectedSignals(jd) {
  if (!jd?.questions) return [];
  return [...new Set(jd.questions.flatMap((q) => q.expectedSignals || []))];
}

export default InterviewRoom;
