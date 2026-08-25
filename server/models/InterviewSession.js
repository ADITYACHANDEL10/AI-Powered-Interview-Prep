import mongoose from 'mongoose';

const transcriptEntrySchema = new mongoose.Schema(
  {
    sender: { type: String, enum: ['ai', 'candidate', 'system'], required: true },
    text: { type: String, required: true },
    timestamp: { type: Date, default: Date.now },
    // Delivery snapshot captured client-side at the moment this turn ended.
    // Stored per-turn so the report can show which answer went off the rails
    // rather than only a session average.
    delivery: {
      wpm: Number,
      fillerCount: Number,
      pitchVariance: Number,
      pitchLabel: String,
      durationMs: Number,
    },
  },
  { _id: false },
);

const interviewSessionSchema = new mongoose.Schema({
  jobDescriptionId: { type: mongoose.Schema.Types.ObjectId, ref: 'JobDescription' },
  roleTitle: String,
  mode: { type: String, enum: ['behavioural', 'technical', 'system-design'], default: 'technical' },
  status: { type: String, enum: ['active', 'completed', 'abandoned'], default: 'active' },

  transcriptTimeline: [transcriptEntrySchema],

  // One path per axis the controller writes. Strict mode drops anything without
  // a path here *silently*, which is how pacingScore and fillerControlScore once
  // survived every in-memory test and vanished only against a real MongoDB — the
  // report then rendered two measured axes as "not measured" after a reload.
  // scripts/test-contract.mjs compares these keys against the controller's.
  metrics: {
    wpm: Number,
    fillerWordCount: Number,
    fillerWordsMap: { type: Map, of: Number, default: undefined },
    pitchVarianceScore: Number,
    pitchLabel: String,
    technicalScore: Number,
    architecturalScore: Number,
    structuralClarityScore: Number,
    pacingScore: Number,
    fillerControlScore: Number,
    overallScore: Number,
    feedbackSummary: String,
    strengths: [String],
    improvements: [String],
    drills: [String],
    speakingSeconds: Number,
  },

  // Raw React Flow graph exactly as submitted, plus the grader's verdict.
  systemDesignTopology: { type: Object, default: undefined },
  systemDesignReview: { type: Object, default: undefined },

  evaluatedBy: { type: String, default: 'mock' },
  createdAt: { type: Date, default: Date.now },
  completedAt: { type: Date, default: null },
});

// The dashboard and report list are both "most recent first" queries.
interviewSessionSchema.index({ createdAt: -1 });

export const InterviewSession =
  mongoose.models.InterviewSession || mongoose.model('InterviewSession', interviewSessionSchema);
