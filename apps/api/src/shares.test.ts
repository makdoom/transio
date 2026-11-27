import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from './app.js';
import { createDb, DEFAULT_DATABASE_URL } from './db/index.js';
import { createInMemoryStorage } from './storage/in-memory-storage.js';

const DATABASE_URL = process.env.DATABASE_URL ?? DEFAULT_DATABASE_URL;

describe('Shares API', () => {
  const { db, client } = createDb(DATABASE_URL);
  const storage = createInMemoryStorage();
  const app = buildApp({ db, storage });

  beforeAll(async () => {
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
    await client.end();
  });

  it('POST /shares creates a pending Share and returns shareToken and presigned putUrl', async () => {
    const response = await app.inject({
      method: 'POST',
      url: '/shares',
      payload: {
        ciphertextSizeBytes: 1024,
        encryptedMetadata: 'iv:ciphertext-metadata',
      },
    });

    expect(response.statusCode).toBe(201);
    const body = response.json() as {
      shareToken: string;
      putUrl: string;
      expiresAt: string;
    };
    expect(body.shareToken).toMatch(/^[A-Za-z0-9_-]{16,}$/);
    expect(body.putUrl).toContain(body.shareToken);
    const expiresAtMs = new Date(body.expiresAt).getTime();
    const expectedMs = Date.now() + 24 * 60 * 60 * 1000;
    expect(Math.abs(expiresAtMs - expectedMs)).toBeLessThan(60_000);
  });

  it('POST /shares rejects invalid ciphertextSizeBytes and missing encryptedMetadata', async () => {
    const zeroBytes = await app.inject({
      method: 'POST',
      url: '/shares',
      payload: { ciphertextSizeBytes: 0, encryptedMetadata: 'iv:meta' },
    });
    expect(zeroBytes.statusCode).toBe(400);

    const negativeBytes = await app.inject({
      method: 'POST',
      url: '/shares',
      payload: { ciphertextSizeBytes: -1, encryptedMetadata: 'iv:meta' },
    });
    expect(negativeBytes.statusCode).toBe(400);

    const justOverLimit = await app.inject({
      method: 'POST',
      url: '/shares',
      payload: {
        ciphertextSizeBytes: 100 * 1024 * 1024 + 1025,
        encryptedMetadata: 'iv:meta',
      },
    });
    expect(justOverLimit.statusCode).toBe(400);

    const missingMetadata = await app.inject({
      method: 'POST',
      url: '/shares',
      payload: { ciphertextSizeBytes: 512, encryptedMetadata: '' },
    });
    expect(missingMetadata.statusCode).toBe(400);
  });

  it('POST /shares/:token/complete transitions a pending Share to active', async () => {
    const createResponse = await app.inject({
      method: 'POST',
      url: '/shares',
      payload: {
        ciphertextSizeBytes: 2048,
        encryptedMetadata: 'iv:ciphertext-metadata',
      },
    });
    const { shareToken } = createResponse.json() as { shareToken: string };

    const completeResponse = await app.inject({
      method: 'POST',
      url: `/shares/${shareToken}/complete`,
    });

    expect(completeResponse.statusCode).toBe(200);
    expect(completeResponse.json()).toEqual({
      shareToken,
      status: 'active',
    });
  });

  it('POST /shares/:token/complete returns 404 when Share Token does not exist', async () => {
    const response = await app.inject({
      method: 'POST',
      url: '/shares/nonexistent-token-123456/complete',
    });

    expect(response.statusCode).toBe(404);
  });

  it('GET /shares/:token returns metadata, size, expiry, and presigned getUrl for an active Share', async () => {
    const createResponse = await app.inject({
      method: 'POST',
      url: '/shares',
      payload: {
        ciphertextSizeBytes: 4096,
        encryptedMetadata: 'iv:encrypted-meta-payload',
      },
    });
    const { shareToken } = createResponse.json() as { shareToken: string };

    await app.inject({
      method: 'POST',
      url: `/shares/${shareToken}/complete`,
    });

    const getResponse = await app.inject({
      method: 'GET',
      url: `/shares/${shareToken}`,
    });

    expect(getResponse.statusCode).toBe(200);
    const body = getResponse.json() as {
      encryptedMetadata: string;
      ciphertextSizeBytes: number;
      expiresAt: string;
      getUrl: string;
    };
    expect(body.encryptedMetadata).toBe('iv:encrypted-meta-payload');
    expect(body.ciphertextSizeBytes).toBe(4096);
    expect(new Date(body.expiresAt).getTime()).toBeGreaterThan(Date.now());
    expect(body.getUrl).toContain(shareToken);
  });

  it('GET /shares/:token returns 404 for unknown or pending Shares', async () => {
    const unknownResponse = await app.inject({
      method: 'GET',
      url: '/shares/nonexistent-token-123456',
    });
    expect(unknownResponse.statusCode).toBe(404);

    const createResponse = await app.inject({
      method: 'POST',
      url: '/shares',
      payload: {
        ciphertextSizeBytes: 512,
        encryptedMetadata: 'iv:pending-meta',
      },
    });
    const { shareToken } = createResponse.json() as { shareToken: string };

    const pendingResponse = await app.inject({
      method: 'GET',
      url: `/shares/${shareToken}`,
    });
    expect(pendingResponse.statusCode).toBe(404);
  });

  it('GET /shares/:token returns 410 and POST /shares/:token/complete rejects expired Shares', async () => {
    const { eq } = await import('drizzle-orm');
    const { shares } = await import('./db/schema.js');

    // Create and complete a Share, then expire it in the DB
    const activeCreate = await app.inject({
      method: 'POST',
      url: '/shares',
      payload: {
        ciphertextSizeBytes: 1024,
        encryptedMetadata: 'iv:expired-active-meta',
      },
    });
    const { shareToken: activeToken } = activeCreate.json() as { shareToken: string };
    await app.inject({
      method: 'POST',
      url: `/shares/${activeToken}/complete`,
    });
    await db
      .update(shares)
      .set({ expiresAt: new Date(Date.now() - 1000) })
      .where(eq(shares.shareToken, activeToken));

    const expiredGetResponse = await app.inject({
      method: 'GET',
      url: `/shares/${activeToken}`,
    });
    expect(expiredGetResponse.statusCode).toBe(410);

    // Create a pending Share and expire it before completion
    const pendingCreate = await app.inject({
      method: 'POST',
      url: '/shares',
      payload: {
        ciphertextSizeBytes: 1024,
        encryptedMetadata: 'iv:expired-pending-meta',
      },
    });
    const { shareToken: pendingToken } = pendingCreate.json() as { shareToken: string };
    await db
      .update(shares)
      .set({ expiresAt: new Date(Date.now() - 1000) })
      .where(eq(shares.shareToken, pendingToken));

    const expiredCompleteResponse = await app.inject({
      method: 'POST',
      url: `/shares/${pendingToken}/complete`,
    });
    expect(expiredCompleteResponse.statusCode).toBe(410);
  });
});
