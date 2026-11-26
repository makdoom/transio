import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from './app.js';
import { createDb, DEFAULT_DATABASE_URL } from './db/index.js';

const DATABASE_URL = process.env.DATABASE_URL ?? DEFAULT_DATABASE_URL;

describe('GET /health', () => {
  const { db, client } = createDb(DATABASE_URL);
  const app = buildApp({ db });

  beforeAll(async () => {
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
    await client.end();
  });

  it('returns 200 with ok status and connected database when Postgres is reachable', async () => {
    const response = await app.inject({
      method: 'GET',
      url: '/health',
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({
      status: 'ok',
      database: 'connected',
    });
  });

  it('returns 503 with error status when Postgres is unreachable', async () => {
    const failingDb = {
      execute: () => Promise.reject(new Error('connection refused')),
    } as unknown as Parameters<typeof buildApp>[0]['db'];

    const failingApp = buildApp({ db: failingDb });
    await failingApp.ready();

    try {
      const response = await failingApp.inject({
        method: 'GET',
        url: '/health',
      });

      expect(response.statusCode).toBe(503);
      expect(response.json()).toEqual({
        status: 'error',
        database: 'disconnected',
      });
    } finally {
      await failingApp.close();
    }
  });
});
