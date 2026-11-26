import { buildApp } from './app.js';
import { createDb, DEFAULT_DATABASE_URL } from './db/index.js';

const DATABASE_URL = process.env.DATABASE_URL ?? DEFAULT_DATABASE_URL;
const API_PORT = Number(process.env.API_PORT ?? 3001);
const API_HOST = process.env.API_HOST ?? '0.0.0.0';
const CORS_ORIGIN = process.env.CORS_ORIGIN ?? 'http://localhost:5173';

const { db, client } = createDb(DATABASE_URL);
const app = buildApp({
  db,
  corsOrigin: CORS_ORIGIN,
  logger: true,
});

const shutdown = async () => {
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
