import { fileURLToPath, URL } from 'node:url';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// The API base is proxied in dev so the browser only ever talks to one origin.
// That keeps getUserMedia's secure-context rules and cookie/CORS behaviour
// simple, and means VITE_API_URL only has to be set for production builds.
const SERVER = process.env.VITE_PROXY_TARGET || 'http://localhost:5050';

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      // Aliased rather than reached with ../../../../ from every component:
      // the scoring module is imported from several directory depths, and
      // relative paths that deep are the kind of thing that breaks silently
      // when a file moves.
      '@shared': fileURLToPath(new URL('../shared', import.meta.url)),
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  server: {
    port: 5173,
    // The client imports ../shared/deliveryScoring.js, which sits outside the
    // Vite root, so the dev server has to be told that path is legitimate.
    fs: { allow: ['..'] },
    proxy: {
      '/api': { target: SERVER, changeOrigin: true },
      '/socket.io': { target: SERVER, ws: true, changeOrigin: true },
    },
  },
  build: {
    outDir: 'dist',
    sourcemap: true,
    rollupOptions: {
      output: {
        // React Flow and Recharts are both heavy and only needed on two of the
        // four routes. Splitting them keeps the interview room's first paint fast.
        manualChunks: {
          flow: ['@xyflow/react'],
          charts: ['recharts'],
        },
      },
    },
  },
});
