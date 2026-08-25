import { store } from '../store/index.js';
import { feedback } from '../services/llm/index.js';
import { pitchLabel } from '../../shared/deliveryScoring.js';

/**
 * Socket.io interview engine.
 *
 * Division of labour, which is the whole architectural argument of this project:
 * the CLIENT owns audio capture, speech recognition and metric computation
 * (it has the microphone and the AudioContext); the SERVER owns conversation
 * state and question selection. Audio never crosses the wire — only text and a
 * small metrics object. That keeps the socket traffic tiny and means the
 * expensive signal processing scales with the number of browsers, not servers.
 *
 * Events in:  interview:join, candidate_speaking, trigger_ai_response, interview:leave
 * Events out: interview:state, interview:ai_turn, interview:live_metrics, interview:error
 */

/** Per-connection conversation state. Keyed by socket id, dropped on disconnect. */
const liveSessions = new Map();

function emptyState(sessionId) {
  return {
    sessionId,
    roleTitle: 'Practice interview',
    skills: [],
    questionQueue: [],
    askedQuestionIds: [],
    currentExpectedSignals: [],
    history: [],
    // Latest interim metrics streamed from the client, for observers/debugging.
    liveMetrics: null,
    busy: false,
  };
}

export function registerInterviewSocket(io) {
  io.on('connection', (socket) => {
    console.log(`[socket] connected ${socket.id}`);
    liveSessions.set(socket.id, emptyState(null));

    /* ---------------------------------------------------------------------- */
    /* Join: bind this socket to a persisted session and load its question set */
    /* ---------------------------------------------------------------------- */
    socket.on('interview:join', async (payload = {}, ack) => {
      try {
        const { sessionId, jobDescriptionId } = payload;
        const state = liveSessions.get(socket.id) || emptyState(sessionId);
        state.sessionId = sessionId || null;

        if (sessionId) {
          const session = await store().sessions.findById(sessionId);
          if (session) {
            state.roleTitle = session.roleTitle || state.roleTitle;
            state.history = session.transcriptTimeline || [];
          }
        }

        const jdId = jobDescriptionId || null;
        if (jdId) {
          const jd = await store().jobDescriptions.findById(jdId);
          if (jd) {
            state.roleTitle = jd.roleTitle || state.roleTitle;
            state.skills = jd.skills || [];
            // Skip anything already asked, so rejoining mid-interview resumes.
            state.questionQueue = (jd.questions || []).filter(
              (q) => !state.askedQuestionIds.includes(q.id),
            );
          }
        }

        liveSessions.set(socket.id, state);
        socket.join(`session:${sessionId || socket.id}`);

        const snapshot = publicState(state);
        socket.emit('interview:state', snapshot);
        if (typeof ack === 'function') ack({ ok: true, state: snapshot });
      } catch (err) {
        console.error('[socket] join failed:', err.message);
        socket.emit('interview:error', { message: 'Could not join that session.' });
        if (typeof ack === 'function') ack({ ok: false, error: err.message });
      }
    });

    /* ---------------------------------------------------------------------- */
    /* candidate_speaking: live transcript + delivery metrics from the browser  */
    /* ---------------------------------------------------------------------- */
    socket.on('candidate_speaking', (payload = {}) => {
      const state = liveSessions.get(socket.id);
      if (!state) return;

      const { transcript, interim, metrics, isFinal } = payload;

      state.liveMetrics = metrics || state.liveMetrics;

      // Interim results fire many times per second. They are deliberately NOT
      // persisted or forwarded to the LLM — they exist so any observer view can
      // mirror what the candidate is saying in real time.
      socket.to(`session:${state.sessionId || socket.id}`).emit('interview:live_metrics', {
        interim: interim || '',
        metrics: metrics || null,
      });

      if (isFinal && transcript && String(transcript).trim()) {
        state.pendingAnswer = String(transcript).trim();
        state.pendingDelivery = normaliseDelivery(metrics);
      }
    });

    /* ---------------------------------------------------------------------- */
    /* trigger_ai_response: commit the answer, decide the next question        */
    /* ---------------------------------------------------------------------- */
    socket.on('trigger_ai_response', async (payload = {}, ack) => {
      const state = liveSessions.get(socket.id);
      if (!state) return;

      // Guard against double-submits from an impatient click or a key repeat:
      // two concurrent LLM calls would interleave and corrupt the transcript.
      if (state.busy) {
        socket.emit('interview:error', { message: 'Still thinking about your last answer.' });
        if (typeof ack === 'function') ack({ ok: false, error: 'busy' });
        return;
      }
      state.busy = true;
      socket.emit('interview:state', { ...publicState(state), thinking: true });

      try {
        const answer = String(payload.transcript || state.pendingAnswer || '').trim();
        const delivery = normaliseDelivery(payload.metrics) || state.pendingDelivery || null;

        // 1. Record the candidate's turn.
        if (answer) {
          const entry = {
            sender: 'candidate',
            text: answer,
            timestamp: new Date(),
            delivery: delivery || undefined,
          };
          state.history = [...state.history, entry];
          if (state.sessionId) await store().sessions.appendTranscript(state.sessionId, entry);
        }

        // 2. Ask the feedback layer what to say next. This always resolves —
        //    the provider layer falls back to the deterministic engine itself.
        const turn = await feedback.nextTurn({
          roleTitle: state.roleTitle,
          skills: state.skills,
          history: state.history,
          questionQueue: state.questionQueue,
          lastAnswer: answer,
          delivery,
          expectedSignals: state.currentExpectedSignals,
        });

        // 3. Advance the queue only when the interviewer moved on.
        if (!turn.isFollowUp) {
          const consumedId = turn.consumedQuestionId || state.questionQueue[0]?.id || null;
          const consumed = state.questionQueue.find((q) => q.id === consumedId) || state.questionQueue[0];
          if (consumed) {
            state.askedQuestionIds = [...state.askedQuestionIds, consumed.id];
            state.questionQueue = state.questionQueue.filter((q) => q.id !== consumed.id);
            state.currentExpectedSignals = consumed.expectedSignals || [];
          }
        }

        // 4. Record and emit the interviewer's turn.
        const aiEntry = {
          sender: 'ai',
          text: turn.text,
          timestamp: new Date(),
          meta: {
            kind: turn.kind,
            isFollowUp: Boolean(turn.isFollowUp),
            engine: turn.engine,
            degraded: Boolean(turn.degraded),
          },
        };
        state.history = [...state.history, aiEntry];
        if (state.sessionId) {
          await store().sessions.appendTranscript(state.sessionId, {
            sender: 'ai',
            text: turn.text,
            timestamp: aiEntry.timestamp,
          });
        }

        state.pendingAnswer = '';
        state.pendingDelivery = null;

        const response = {
          text: turn.text,
          kind: turn.kind,
          isFollowUp: Boolean(turn.isFollowUp),
          coveredSignals: turn.coveredSignals || [],
          missedSignals: turn.missedSignals || [],
          technicalScore: turn.technicalScore ?? null,
          questionsRemaining: state.questionQueue.length,
          terminal: Boolean(turn.terminal),
          engine: turn.engine || 'mock',
          degraded: Boolean(turn.degraded),
        };

        socket.emit('interview:ai_turn', response);
        socket.emit('interview:state', publicState(state));
        if (typeof ack === 'function') ack({ ok: true, turn: response });
      } catch (err) {
        console.error('[socket] ai response failed:', err.stack || err.message);
        socket.emit('interview:error', {
          message: 'Could not generate the next question. Your transcript is safe — try again.',
        });
        if (typeof ack === 'function') ack({ ok: false, error: err.message });
      } finally {
        state.busy = false;
      }
    });

    socket.on('interview:leave', () => {
      liveSessions.delete(socket.id);
    });

    socket.on('disconnect', (reason) => {
      console.log(`[socket] disconnected ${socket.id} (${reason})`);
      liveSessions.delete(socket.id);
    });
  });
}

/** Only the fields the client needs — never the whole server-side state object. */
function publicState(state) {
  return {
    sessionId: state.sessionId,
    roleTitle: state.roleTitle,
    questionsRemaining: state.questionQueue.length,
    questionsAsked: state.askedQuestionIds.length,
    turnCount: state.history.length,
    thinking: false,
  };
}

/** Accept the client's metrics object defensively; it comes from the browser. */
function normaliseDelivery(metrics) {
  if (!metrics || typeof metrics !== 'object') return null;
  const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : undefined);
  const variance = num(metrics.pitchVariance);
  return {
    wpm: num(metrics.wpm),
    fillerCount: num(metrics.fillerCount),
    pitchVariance: variance,
    pitchLabel: metrics.pitchLabel || (variance != null ? pitchLabel(variance) : undefined),
    durationMs: num(metrics.durationMs),
  };
}
