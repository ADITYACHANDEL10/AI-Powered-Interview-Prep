/** 404 for unmatched /api routes, so the client gets JSON rather than HTML. */
export function notFound(req, res) {
  res.status(404).json({ error: `No route for ${req.method} ${req.originalUrl}` });
}

/**
 * Terminal error handler.
 *
 * Logs the stack server-side but returns only a message to the client. In
 * development the stack is included, because debugging a socket-heavy app
 * through a redacted 500 is miserable.
 */
export function errorHandler(err, _req, res, _next) {
  const status = err.status || err.statusCode || 500;

  if (status >= 500) {
    console.error('[error]', err.stack || err.message);
  } else {
    console.warn(`[error ${status}]`, err.message);
  }

  res.status(status).json({
    error: err.message || 'Something went wrong.',
    ...(process.env.NODE_ENV !== 'production' && status >= 500 ? { stack: err.stack } : {}),
  });
}
