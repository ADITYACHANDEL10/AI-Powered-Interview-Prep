import { store } from '../store/index.js';
import { feedback } from '../services/llm/index.js';
import { deriveAxes, AXIS_LABELS, practiceDrills } from '../../shared/deliveryScoring.js';

/**
 * Grade a submitted React Flow topology.
 *
 * The heavy lifting is deterministic (topologyRules via the feedback layer), so
 * this returns a real architectural critique whether or not an LLM is
 * configured. Accepts either a bare { nodes, edges } body or one wrapped in
 * { topology }, because the canvas component and ad-hoc callers differ.
 */
export async function evaluateCanvas(req, res, next) {
  try {
    const topology = req.body?.topology || { nodes: req.body?.nodes, edges: req.body?.edges };
    const roleTitle = req.body?.roleTitle || '';
    const sessionId = req.body?.sessionId || null;

    if (!Array.isArray(topology.nodes)) {
      return res.status(400).json({ error: 'Expected a graph with a `nodes` array.' });
    }

    const review = await feedback.reviewCanvas({ topology, roleTitle });

    // Persist onto the session if one was supplied, so the report can show it.
    if (sessionId) {
      await store().sessions.update(sessionId, {
        systemDesignTopology: topology,
        systemDesignReview: review,
        'metrics.architecturalScore': review.score,
      });
    }

    return res.json({
      review,
      degraded: Boolean(review.degraded),
      engine: review.reviewedBy || review.engine || 'mock',
    });
  } catch (err) {
    return next(err);
  }
}

/** Create a session up front so socket turns and canvas grades share one id. */
export async function createSession(req, res, next) {
  try {
    const { jobDescriptionId, mode } = req.body || {};
    let roleTitle = req.body?.roleTitle || 'Practice interview';

    if (jobDescriptionId) {
      const jd = await store().jobDescriptions.findById(jobDescriptionId);
      if (jd) roleTitle = jd.roleTitle;
    }

    const session = await store().sessions.create({
      jobDescriptionId: jobDescriptionId || null,
      roleTitle,
      mode: mode || 'technical',
      status: 'active',
      transcriptTimeline: [],
      metrics: {},
    });

    return res.status(201).json({ session });
  } catch (err) {
    return next(err);
  }
}

export async function getSession(req, res, next) {
  try {
    const session = await store().sessions.findById(req.params.id);
    if (!session) return res.status(404).json({ error: 'Session not found.' });
    return res.json({ session });
  } catch (err) {
    return next(err);
  }
}

export async function listSessions(_req, res, next) {
  try {
    return res.json({ sessions: await store().sessions.list(50) });
  } catch (err) {
    return next(err);
  }
}

/**
 * Finalise a session: fold the accumulated transcript and delivery metrics into
 * the five radar axes, ask the feedback layer for a written debrief, persist,
 * and return the completed report.
 */
export async function completeSession(req, res, next) {
  try {
    const id = req.params.id;
    const session = await store().sessions.findById(id);
    if (!session) return res.status(404).json({ error: 'Session not found.' });

    const answers = (session.transcriptTimeline || []).filter((t) => t.sender === 'candidate');
    const transcriptText = answers.map((a) => a.text).join('\n');

    // Prefer client-measured delivery (it saw the audio); fall back to body.
    const delivery = req.body?.metrics || {};
    const wordCount = transcriptText.split(/\s+/).filter(Boolean).length;
    const expectedSignals = req.body?.expectedSignals || [];

    const { axes, overall, pitchVarianceScore } = deriveAxes({
      wpm: delivery.wpm,
      fillerCount: delivery.fillerWordCount,
      wordCount,
      pitchVariance: delivery.pitchVariance,
      transcriptText,
      expectedSignals,
      architecturalScore: session.systemDesignReview?.score ?? null,
      technicalScore: delivery.technicalScore ?? null,
    });

    const summary = await feedback.summariseSession({
      roleTitle: session.roleTitle,
      transcript: session.transcriptTimeline || [],
      metrics: {
        wpm: delivery.wpm,
        fillerWordCount: delivery.fillerWordCount,
        wordCount,
        pitchLabel: delivery.pitchLabel,
        topFillers: delivery.topFillers,
        fillerWordsMap: delivery.fillerWordsMap,
        structuralClarityScore: axes.structuralClarity,
        technicalScore: axes.technicalAccuracy,
        overallScore: overall,
      },
      topologyReview: session.systemDesignReview || null,
    });

    // Drills are derived here rather than asked of the model, so the report page
    // always has something actionable and the exercises can never contradict the
    // scores printed beside them. A null axis yields no drill.
    const drills = practiceDrills(axes);

    const metrics = {
      wpm: delivery.wpm ?? null,
      fillerWordCount: delivery.fillerWordCount ?? null,
      fillerWordsMap: delivery.fillerWordsMap || undefined,
      pitchVarianceScore,
      pitchLabel: delivery.pitchLabel || null,
      technicalScore: axes.technicalAccuracy,
      architecturalScore: axes.architecturalCompleteness,
      structuralClarityScore: axes.structuralClarity,
      pacingScore: axes.pacing,
      fillerControlScore: axes.fillerControl,
      overallScore: overall,
      feedbackSummary: summary.feedbackSummary,
      strengths: summary.strengths || [],
      improvements: summary.improvements || [],
      drills,
      speakingSeconds: delivery.speakingSeconds ?? null,
    };

    const updated = await store().sessions.update(id, {
      status: 'completed',
      completedAt: new Date(),
      metrics,
      evaluatedBy: summary.engine || summary.generatedBy || 'mock',
    });

    return res.json({
      session: updated,
      report: {
        axes,
        axisLabels: AXIS_LABELS,
        overall,
        benchmarks: req.body?.benchmarks || null,
        summary: { ...summary, drills },
        systemDesignReview: session.systemDesignReview || null,
      },
      degraded: Boolean(summary.degraded),
      engine: summary.engine || 'mock',
    });
  } catch (err) {
    return next(err);
  }
}
