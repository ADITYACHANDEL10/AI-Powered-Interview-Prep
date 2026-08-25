/**
 * Standalone seeder: `npm run seed` from the server directory.
 *
 * Wipes and reinserts the sample job descriptions. Useful against a real
 * MongoDB; pointless against the in-memory driver (which starts empty anyway),
 * so it says so rather than pretending to have done something.
 */
import { connectDatabase, disconnectDatabase } from '../config/db.js';
import { initStore, storeName } from '../store/index.js';
import { SAMPLE_JOB_DESCRIPTIONS } from './seedData.js';

async function run() {
  const useMongo = await connectDatabase();
  initStore({ useMongo });

  if (!useMongo) {
    console.log('[seed] No MONGO_URI configured, so storage is in-memory and nothing persists.');
    console.log('[seed] The server seeds these samples automatically on every boot — no action needed.');
    process.exit(0);
  }

  console.log(`[seed] target: ${storeName()}`);

  const { store } = await import('../store/index.js');
  await store().jobDescriptions.deleteAll();
  await store().sessions.deleteAll();
  console.log('[seed] cleared job descriptions and sessions.');

  for (const jd of SAMPLE_JOB_DESCRIPTIONS) {
    const saved = await store().jobDescriptions.create({ ...jd, rawText: '', generatedBy: 'seed' });
    console.log(`[seed] + ${saved.roleTitle} (${saved.questions.length} questions)`);
  }

  await disconnectDatabase();
  console.log('[seed] done.');
  process.exit(0);
}

run().catch((err) => {
  console.error('[seed] failed:', err.message);
  process.exit(1);
});
