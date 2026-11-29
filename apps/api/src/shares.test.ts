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

  it('POST /shares supports expiryPreset (1h, 5h, 24h, 7d) and burnOnDownload, rejecting invalid values', async () => {
    const oneHour = await app.inject({
      method: 'POST',
      url: '/shares',
      payload: {
        ciphertextSizeBytes: 1024,
        encryptedMetadata: 'iv:meta-1h',
        expiryPreset: '1h',
        burnOnDownload: true,
      },
    });
    expect(oneHour.statusCode).toBe(201);
    const oneHourBody = oneHour.json() as { shareToken: string; expiresAt: string };
    expect(
      Math.abs(new Date(oneHourBody.expiresAt).getTime() - (Date.now() + 60 * 60 * 1000)),
    ).toBeLessThan(60_000);

    await app.inject({ method: 'POST', url: `/shares/${oneHourBody.shareToken}/complete` });
    const getOneHour = await app.inject({
      method: 'GET',
      url: `/shares/${oneHourBody.shareToken}`,
    });
    expect(getOneHour.statusCode).toBe(200);
    expect((getOneHour.json() as { burnOnDownload: boolean }).burnOnDownload).toBe(true);

    const fiveHours = await app.inject({
      method: 'POST',
      url: '/shares',
      payload: {
        ciphertextSizeBytes: 1024,
        encryptedMetadata: 'iv:meta-5h',
        expiryPreset: '5h',
      },
    });
    expect(fiveHours.statusCode).toBe(201);
    expect(
      Math.abs(
        new Date((fiveHours.json() as { expiresAt: string }).expiresAt).getTime() -
          (Date.now() + 5 * 60 * 60 * 1000),
      ),
    ).toBeLessThan(60_000);

    const sevenDays = await app.inject({
      method: 'POST',
      url: '/shares',
      payload: {
        ciphertextSizeBytes: 1024,
        encryptedMetadata: 'iv:meta-7d',
        expiryPreset: '7d',
      },
    });
    expect(sevenDays.statusCode).toBe(201);
    expect(
      Math.abs(
        new Date((sevenDays.json() as { expiresAt: string }).expiresAt).getTime() -
          (Date.now() + 7 * 24 * 60 * 60 * 1000),
      ),
    ).toBeLessThan(60_000);

    const invalidPreset = await app.inject({
      method: 'POST',
      url: '/shares',
      payload: {
        ciphertextSizeBytes: 1024,
        encryptedMetadata: 'iv:meta',
        expiryPreset: '7h',
      },
    });
    expect(invalidPreset.statusCode).toBe(400);

    const invalidBurn = await app.inject({
      method: 'POST',
      url: '/shares',
      payload: {
        ciphertextSizeBytes: 1024,
        encryptedMetadata: 'iv:meta',
        burnOnDownload: 'yes',
      },
    });
    expect(invalidBurn.statusCode).toBe(400);
  });

  it('POST /shares/:token/burn burns a Burn on Download Share, deletes its blob, and is idempotent', async () => {
    const createBurnable = await app.inject({
      method: 'POST',
      url: '/shares',
      payload: {
        ciphertextSizeBytes: 1024,
        encryptedMetadata: 'iv:burn-meta',
        burnOnDownload: true,
      },
    });
    const { shareToken } = createBurnable.json() as { shareToken: string };
    await app.inject({ method: 'POST', url: `/shares/${shareToken}/complete` });

    const burnResponse = await app.inject({
      method: 'POST',
      url: `/shares/${shareToken}/burn`,
    });
    expect(burnResponse.statusCode).toBe(200);
    expect(burnResponse.json()).toEqual({ shareToken, status: 'burned' });
    expect(storage.deletedObjects).toContain(shareToken);

    // Subsequent GET returns 410 SHARE_BURNED
    const getAfterBurn = await app.inject({
      method: 'GET',
      url: `/shares/${shareToken}`,
    });
    expect(getAfterBurn.statusCode).toBe(410);
    expect(getAfterBurn.json()).toEqual({
      error: 'Share has been burned',
      code: 'SHARE_BURNED',
    });

    // Idempotent second burn returns 200 without deleting again
    const deletedCountBefore = storage.deletedObjects.filter((t) => t === shareToken).length;
    const secondBurn = await app.inject({
      method: 'POST',
      url: `/shares/${shareToken}/burn`,
    });
    expect(secondBurn.statusCode).toBe(200);
    expect(storage.deletedObjects.filter((t) => t === shareToken).length).toBe(deletedCountBefore);

    // Non-burnable Share returns 409
    const createNormal = await app.inject({
      method: 'POST',
      url: '/shares',
      payload: {
        ciphertextSizeBytes: 1024,
        encryptedMetadata: 'iv:normal-meta',
        burnOnDownload: false,
      },
    });
    const { shareToken: normalToken } = createNormal.json() as { shareToken: string };
    await app.inject({ method: 'POST', url: `/shares/${normalToken}/complete` });
    const burnNormal = await app.inject({
      method: 'POST',
      url: `/shares/${normalToken}/burn`,
    });
    expect(burnNormal.statusCode).toBe(409);
  });

  it('runShareCleanupSweep marks expired Shares and retries failed R2 deletions', async () => {
    const { eq } = await import('drizzle-orm');
    const { shares } = await import('./db/schema.js');
    const { runShareCleanupSweep } = await import('./shares/cleanup.js');

    // 1. Simulate transient storage failure during burn
    const burnFailCreate = await app.inject({
      method: 'POST',
      url: '/shares',
      payload: {
        ciphertextSizeBytes: 1024,
        encryptedMetadata: 'iv:retry-burn',
        burnOnDownload: true,
      },
    });
    const { shareToken: retryToken } = burnFailCreate.json() as { shareToken: string };
    await app.inject({ method: 'POST', url: `/shares/${retryToken}/complete` });

    const originalDelete = storage.deleteObject;
    storage.deleteObject = async () => {
      throw new Error('Transient R2 outage');
    };
    const burnDuringOutage = await app.inject({
      method: 'POST',
      url: `/shares/${retryToken}/burn`,
    });
    expect(burnDuringOutage.statusCode).toBe(200);
    storage.deleteObject = originalDelete;

    // 2. Create an expired active Share that was never read
    const expiredCreate = await app.inject({
      method: 'POST',
      url: '/shares',
      payload: {
        ciphertextSizeBytes: 1024,
        encryptedMetadata: 'iv:sweep-expired',
        expiryPreset: '1h',
      },
    });
    const { shareToken: expiredToken } = expiredCreate.json() as { shareToken: string };
    await app.inject({ method: 'POST', url: `/shares/${expiredToken}/complete` });
    await db
      .update(shares)
      .set({ expiresAt: new Date(Date.now() - 1000) })
      .where(eq(shares.shareToken, expiredToken));

    await runShareCleanupSweep({ db, storage });

    expect(storage.deletedObjects).toContain(retryToken);
    expect(storage.deletedObjects).toContain(expiredToken);

    const getExpired = await app.inject({
      method: 'GET',
      url: `/shares/${expiredToken}`,
    });
    expect(getExpired.statusCode).toBe(410);
    expect(getExpired.json()).toEqual({
      error: 'Share has expired',
      code: 'SHARE_EXPIRED',
    });

    // Second sweep should not re-delete already deleted blobs
    const retryDeletesBefore = storage.deletedObjects.filter((t) => t === retryToken).length;
    const expiredDeletesBefore = storage.deletedObjects.filter((t) => t === expiredToken).length;
    await runShareCleanupSweep({ db, storage });
    expect(storage.deletedObjects.filter((t) => t === retryToken).length).toBe(retryDeletesBefore);
    expect(storage.deletedObjects.filter((t) => t === expiredToken).length).toBe(expiredDeletesBefore);
  });
});
