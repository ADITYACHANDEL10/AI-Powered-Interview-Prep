import { Router } from 'express';
import { handleUpload } from '../middleware/upload.js';
import {
  uploadJobDescription,
  listJobDescriptions,
  getJobDescription,
} from '../controllers/jobDescriptionController.js';
import {
  evaluateCanvas,
  createSession,
  getSession,
  listSessions,
  completeSession,
} from '../controllers/interviewController.js';
import { feedbackStatus } from '../services/llm/index.js';
import { storeName } from '../store/index.js';

const router = Router();

/**
 * Health endpoint exists so the client can tell the user the truth about what
 * is running — which storage driver, which feedback engine — rather than
 * silently pretending an LLM is answering when the deterministic engine is.
 */
router.get('/health', (_req, res) => {
  res.json({
    ok: true,
    storage: storeName(),
    feedback: feedbackStatus(),
    uptimeSeconds: Math.round(process.uptime()),
  });
});

// Job descriptions
router.post('/jd/upload', handleUpload, uploadJobDescription);
router.get('/jd', listJobDescriptions);
router.get('/jd/:id', getJobDescription);

// Interview sessions
router.post('/interview/sessions', createSession);
router.get('/interview/sessions', listSessions);
router.get('/interview/sessions/:id', getSession);
router.post('/interview/sessions/:id/complete', completeSession);

// System design canvas grading
router.post('/interview/evaluate-canvas', evaluateCanvas);

export default router;
