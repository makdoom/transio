import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

const rootEnvPath = resolve(dirname(fileURLToPath(import.meta.url)), '../../../.env');
dotenv.config({ path: rootEnvPath });
dotenv.config();

import { buildApp } from './app.js';
import { createDb, DEFAULT_DATABASE_URL } from './db/index.js';
import { runShareCleanupSweep } from './shares/cleanup.js';
import { createInMemoryStorage } from './storage/in-memory-storage.js';
import { createR2Storage } from './storage/r2-storage.js';

const isProduction = process.env.NODE_ENV === 'production';

if (isProduction && !process.env.DATABASE_URL) {
  throw new Error('DATABASE_URL must be set in production');
}

const DATABASE_URL = process.env.DATABASE_URL ?? DEFAULT_DATABASE_URL;
const API_PORT = Number(process.env.PORT ?? process.env.API_PORT ?? 3001);
const API_HOST = process.env.API_HOST ?? '0.0.0.0';
const CORS_ORIGIN = process.env.CORS_ORIGIN ?? 'http://localhost:5173';

const hasR2Config = Boolean(
  process.env.R2_ACCOUNT_ID &&
    process.env.R2_ACCESS_KEY_ID &&
    process.env.R2_SECRET_ACCESS_KEY &&
    process.env.R2_BUCKET_NAME,
);

if (isProduction && !hasR2Config) {
  throw new Error(
    'R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, and R2_BUCKET_NAME must be set in production',
  );
}

const storage = hasR2Config
  ? createR2Storage({
      accountId: process.env.R2_ACCOUNT_ID!,
      accessKeyId: process.env.R2_ACCESS_KEY_ID!,
      secretAccessKey: process.env.R2_SECRET_ACCESS_KEY!,
      bucketName: process.env.R2_BUCKET_NAME!,
    })
  : createInMemoryStorage();

const { db, client } = createDb(DATABASE_URL);
const app = buildApp({
  db,
  storage,
  corsOrigin: CORS_ORIGIN,
  logger: true,
});

const CLEANUP_SWEEP_INTERVAL_MS = 5 * 60 * 1000;
const cleanupTimer = setInterval(() => {
  void runShareCleanupSweep({ db, storage, logger: app.log }).catch((error) => {
    app.log.error(error, 'Share cleanup sweep failed');
  });
}, CLEANUP_SWEEP_INTERVAL_MS);
cleanupTimer.unref();

const shutdown = async () => {
  clearInterval(cleanupTimer);
  await app.close();
  await client.end();
  process.exit(0);
};

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

try {
  await app.listen({ port: API_PORT, host: API_HOST });
} catch (error) {
  app.log.error(error);
  await client.end();
  process.exit(1);
}
