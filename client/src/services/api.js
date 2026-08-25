import axios from 'axios';

/**
 * REST client.
 *
 * Base URL is relative in development so Vite's proxy forwards /api to the
 * Express port without any CORS involvement; VITE_API_URL overrides it for a
 * deployed build where the two are on different origins.
 */
const client = axios.create({
  baseURL: import.meta.env.VITE_API_URL || '/api',
  timeout: 45000,
  headers: { 'Content-Type': 'application/json' },
});

/**
 * Axios errors are unhelpful to render ("Request failed with status code 500").
 * Unwrap the server's own message so the UI can show the real reason.
 */
function unwrap(err) {
  if (err.response?.data?.error) return new Error(err.response.data.error);
  if (err.response?.data?.message) return new Error(err.response.data.message);
  if (err.code === 'ECONNABORTED') return new Error('The server took too long to respond.');
  if (err.code === 'ERR_NETWORK') {
    return new Error('Cannot reach the server. Is it running on port 5050?');
  }
  return new Error(err.message || 'Something went wrong.');
}

async function run(promise) {
  try {
    const { data } = await promise;
    return data;
  } catch (err) {
    throw unwrap(err);
  }
}

export const api = {
  health: () => run(client.get('/health')),

  /* ----------------------------- job descriptions ----------------------- */

  listJobDescriptions: () => run(client.get('/jd')),
  getJobDescription: (id) => run(client.get(`/jd/${id}`)),

  /**
   * Upload accepts either a PDF file or pasted text. Content-Type is deleted
   * for the file case so the browser can set its own multipart boundary.
   */
  uploadJobDescription: ({ file, text, roleTitle, company }) => {
    if (file) {
      const form = new FormData();
      form.append('file', file);
      if (roleTitle) form.append('roleTitle', roleTitle);
      if (company) form.append('company', company);
      return run(
        client.post('/jd/upload', form, { headers: { 'Content-Type': undefined } }),
      );
    }
    return run(client.post('/jd/upload', { text, roleTitle, company }));
  },

  /* -------------------------------- sessions ---------------------------- */

  createSession: (payload) => run(client.post('/interview/sessions', payload)),
  listSessions: () => run(client.get('/interview/sessions')),
  getSession: (id) => run(client.get(`/interview/sessions/${id}`)),
  completeSession: (id, payload) =>
    run(client.post(`/interview/sessions/${id}/complete`, payload)),

  /* --------------------------------- canvas ----------------------------- */

  evaluateCanvas: (payload) => run(client.post('/interview/evaluate-canvas', payload)),
};

export default api;
