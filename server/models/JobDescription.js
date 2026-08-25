import mongoose from 'mongoose';

const questionSchema = new mongoose.Schema(
  {
    id: String,
    prompt: String,
    // behavioural | technical | system-design
    kind: { type: String, default: 'technical' },
    // What a strong answer must touch. Used by the evaluator to score coverage
    // instead of asking the model to invent a rubric at grading time.
    expectedSignals: [String],
    difficulty: { type: String, default: 'mid' },
  },
  { _id: false },
);

const jobDescriptionSchema = new mongoose.Schema({
  roleTitle: { type: String, required: true },
  company: { type: String, default: '' },
  seniority: { type: String, default: 'mid' },
  sourceFilename: { type: String, default: '' },
  rawText: { type: String, default: '' },
  skills: [String],
  responsibilities: [String],
  questions: [questionSchema],
  // Per-axis target scores this role is graded against, 0-100. Drives the
  // benchmark polygon on the radar chart.
  benchmarks: {
    technicalAccuracy: { type: Number, default: 75 },
    pacing: { type: Number, default: 80 },
    fillerControl: { type: Number, default: 80 },
    architecturalCompleteness: { type: Number, default: 70 },
    structuralClarity: { type: Number, default: 75 },
  },
  generatedBy: { type: String, default: 'mock' },
  createdAt: { type: Date, default: Date.now },
});

export const JobDescription =
  mongoose.models.JobDescription || mongoose.model('JobDescription', jobDescriptionSchema);
