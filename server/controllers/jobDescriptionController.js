import { store } from '../store/index.js';
import { feedback } from '../services/llm/index.js';
import { benchmarksFor } from '../../shared/deliveryScoring.js';

/**
 * Extract text from an uploaded PDF buffer.
 *
 * pdf-parse is imported dynamically and defensively: some published builds run
 * a debug harness on import when required at the top level, which throws in
 * production. Importing it lazily inside the handler sidesteps that and keeps
 * the module out of the boot path.
 */
async function extractPdfText(buffer) {
  const mod = await import('pdf-parse');
  const pdfParse = mod.default || mod;
  const parsed = await pdfParse(buffer);
  return (parsed.text || '')
    .replace(/\r\n?/g, '\n')          // normalise Windows/Mac line endings
    .replace(/\u0000/g, '')           // pdf-parse can emit stray NULs
    .replace(/\u00a0/g, ' ')          // PDFs are full of non-breaking spaces
    .replace(/[ \t]{2,}/g, ' ')       // collapse the ragged spacing of extracted text
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export async function uploadJobDescription(req, res, next) {
  try {
    let text = '';
    let filename = '';

    if (req.file) {
      filename = req.file.originalname || 'upload.pdf';
      text = await extractPdfText(req.file.buffer);
    } else if (req.body?.text) {
      // Pasting a JD is a first-class path, not a fallback: it's how the demo
      // works on a phone where uploading a PDF is friction.
      text = String(req.body.text).trim();
      filename = req.body.filename || 'pasted-description.txt';
    }

    if (!text || text.length < 40) {
      return res.status(422).json({
        error: 'Could not read enough text from that input. Paste the description text instead, or try a text-based (non-scanned) PDF.',
      });
    }

    const parsed = await feedback.parseJobDescription({ text, filename });

    // What the user typed wins over what the parser inferred. The form has
    // always submitted these two fields and this controller used to ignore
    // them, so a correctly typed employer name was discarded and every uploaded
    // role rendered as "Unspecified company".
    const roleTitle = String(req.body?.roleTitle || '').trim() || parsed.roleTitle || 'Software Engineer';
    const company = String(req.body?.company || '').trim() || parsed.company || '';
    const seniority = parsed.seniority || 'mid';

    const saved = await store().jobDescriptions.create({
      roleTitle,
      company,
      seniority,
      sourceFilename: filename,
      rawText: text.slice(0, 20000),
      skills: parsed.skills || [],
      responsibilities: parsed.responsibilities || [],
      questions: parsed.questions || [],
      // Derived from seniority so the radar's benchmark polygon renders for
      // uploaded roles too, not just the two seeded ones. The Mongoose schema
      // defaults these, but the in-memory driver has no defaults, so relying on
      // the schema made the feature depend on which store was active.
      benchmarks: benchmarksFor(seniority),
      generatedBy: parsed.generatedBy || parsed.engine || 'mock',
    });

    return res.status(201).json({
      jobDescription: saved,
      degraded: Boolean(parsed.degraded),
      engine: parsed.engine || parsed.generatedBy || 'mock',
    });
  } catch (err) {
    return next(err);
  }
}

export async function listJobDescriptions(_req, res, next) {
  try {
    return res.json({ jobDescriptions: await store().jobDescriptions.list(50) });
  } catch (err) {
    return next(err);
  }
}

export async function getJobDescription(req, res, next) {
  try {
    const jd = await store().jobDescriptions.findById(req.params.id);
    if (!jd) return res.status(404).json({ error: 'Job description not found.' });
    return res.json({ jobDescription: jd });
  } catch (err) {
    return next(err);
  }
}
