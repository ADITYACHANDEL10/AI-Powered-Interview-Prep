import multer from 'multer';
import { config } from '../config/env.js';

/**
 * PDF upload handling.
 *
 * memoryStorage rather than disk: the buffer is parsed to text immediately and
 * the original is never needed again, so writing it to disk would only create
 * cleanup obligations and a place for uploads to accumulate.
 */
export const uploadPdf = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: config.maxUploadBytes, files: 1 },
  fileFilter(_req, file, cb) {
    const looksLikePdf =
      file.mimetype === 'application/pdf' || /\.pdf$/i.test(file.originalname || '');
    if (looksLikePdf) return cb(null, true);
    return cb(new UploadTypeError('Only PDF files are accepted.'));
  },
}).single('file');

export class UploadTypeError extends Error {
  constructor(message) {
    super(message);
    this.name = 'UploadTypeError';
    this.status = 415;
  }
}

/**
 * Wrap the multer middleware so its errors become clean JSON instead of the
 * default HTML error page, and so an absent file is not treated as fatal —
 * the controller also accepts pasted text.
 */
export function handleUpload(req, res, next) {
  uploadPdf(req, res, (err) => {
    if (!err) return next();

    if (err instanceof UploadTypeError) {
      return res.status(415).json({ error: err.message });
    }
    if (err.code === 'LIMIT_FILE_SIZE') {
      return res.status(413).json({
        error: `That file is larger than the ${Math.round(config.maxUploadBytes / 1024 / 1024)}MB limit.`,
      });
    }
    return res.status(400).json({ error: err.message || 'Upload failed.' });
  });
}
