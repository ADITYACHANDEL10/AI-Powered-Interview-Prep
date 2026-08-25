import mongoose from 'mongoose';
import { config } from './env.js';

/**
 * Connect to MongoDB if a URI was supplied.
 *
 * Returns true when a live connection is established, false otherwise. A false
 * return is not an error path — it tells the storage layer to use the in-memory
 * repository so the product still runs end to end on a machine with no Mongo.
 */
export async function connectDatabase() {
  if (!config.mongoUri) return false;

  mongoose.set('strictQuery', true);

  try {
    await mongoose.connect(config.mongoUri, {
      serverSelectionTimeoutMS: 5000,
      socketTimeoutMS: 20000,
    });

    mongoose.connection.on('error', (err) => {
      console.error('[db] connection error:', err.message);
    });
    mongoose.connection.on('disconnected', () => {
      console.warn('[db] disconnected — writes will fail until it reconnects.');
    });

    return true;
  } catch (err) {
    console.warn(`[db] could not reach MongoDB (${err.message}).`);
    return false;
  }
}

export async function disconnectDatabase() {
  if (mongoose.connection.readyState !== 0) {
    await mongoose.disconnect();
  }
}
