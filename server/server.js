import http from 'node:http';
import express from 'express';
import cors from 'cors';
import { Server as SocketServer } from 'socket.io';

import { config } from './config/env.js';
import { connectDatabase } from './config/db.js';
import { initStore, storeName } from './store/index.js';
import { feedbackStatus } from './services/llm/index.js';
import { registerInterviewSocket } from './sockets/interviewSocket.js';
import apiRoutes from './routes/index.js';
import { notFound, errorHandler } from './middleware/errorHandler.js';
import { seedIfEmpty } from './seed/seedData.js';

async function bootstrap() {
  const app = express();

  app.use(cors({ origin: config.clientOrigin, credentials: true }));
  // JSON limit is generous because a system-design topology with 40 nodes plus
  // a full transcript is a legitimately large body.
  app.use(express.json({ limit: '2mb' }));
  app.use(express.urlencoded({ extended: true }));

  // Storage first: routes and sockets both assume the store exists.
  const useMongo = await connectDatabase();
  initStore({ useMongo });

  // Seed sample content so a fresh clone has something to click immediately.
  const seeded = await seedIfEmpty();

  app.use('/api', apiRoutes);
  app.use('/api', notFound);
  app.use(errorHandler);

  const server = http.createServer(app);

  const io = new SocketServer(server, {
    cors: { 
      origin: [config.clientOrigin, 'https://ai-powered-interview-prep-seven.vercel.app'], 
      methods: ['GET', 'POST'], 
      credentials: true 
    },
    // Interim speech results arrive frequently; a slightly longer ping timeout
    // avoids dropping a connection while the tab is briefly busy processing audio.
    pingTimeout: 25000,
    pingInterval: 10000,
  });

  registerInterviewSocket(io);

  server.listen(config.port, () => {
    const status = feedbackStatus();
    console.log('');
    console.log('  Loopback server');
    console.log(`  ├─ listening   http://localhost:${config.port}`);
    console.log(`  ├─ client CORS ${config.clientOrigin}`);
    console.log(`  ├─ storage     ${storeName()}${useMongo ? '' : '  (set MONGO_URI to persist between restarts)'}`);
    console.log(`  ├─ feedback    ${status.active}${status.active === 'mock' ? '  (deterministic engine — no API key needed)' : ''}`);
    if (status.downgradeReason && status.requested !== 'mock') {
      console.log(`  │  └─ note: ${status.downgradeReason}`);
    }
    console.log(`  └─ seed data   ${seeded ? 'inserted sample job descriptions' : 'existing data found, nothing seeded'}`);
    console.log('');
  });

  // Without this, a crash inside an async socket handler can leave the process
  // running in a half-dead state that is far harder to debug than a clean exit.
  const shutdown = (signal) => async () => {
    console.log(`\n[server] ${signal} received, shutting down.`);
    io.close();
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(1), 5000).unref();
  };
  process.on('SIGINT', shutdown('SIGINT'));
  process.on('SIGTERM', shutdown('SIGTERM'));
  process.on('unhandledRejection', (reason) => {
    console.error('[server] unhandled rejection:', reason);
  });
}

bootstrap().catch((err) => {
  console.error('[server] failed to start:', err);
  process.exit(1);
});
