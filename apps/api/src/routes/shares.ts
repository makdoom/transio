import { randomBytes } from 'node:crypto';
import { and, eq, gt } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import type { Database } from '../db/index.js';
import { shares } from '../db/schema.js';
import { deleteBlobAndRecord } from '../shares/cleanup.js';
import type { StoragePort } from '../storage/storage-port.js';

const MAX_CIPHERTEXT_SIZE_BYTES = 100 * 1024 * 1024 + 1024; // 100 MB + encryption overhead

const EXPIRY_PRESET_MS = {
  '1h': 60 * 60 * 1000,
  '5h': 5 * 60 * 60 * 1000,
  '24h': 24 * 60 * 60 * 1000,
  '7d': 7 * 24 * 60 * 60 * 1000,
} as const;

type ExpiryPreset = keyof typeof EXPIRY_PRESET_MS;

function isExpiryPreset(value: unknown): value is ExpiryPreset {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(EXPIRY_PRESET_MS, value);
}

interface CreateShareBody {
  ciphertextSizeBytes?: unknown;
  encryptedMetadata?: unknown;
  expiryPreset?: unknown;
  burnOnDownload?: unknown;
}

/**
 * Registers Share lifecycle routes (`POST /shares`, `POST /shares/:token/complete`, `GET /shares/:token`).
 */
export function registerShareRoutes(
  app: FastifyInstance,
  { db, storage }: { db: Database; storage: StoragePort },
) {
  app.post<{ Body: CreateShareBody }>('/shares', async (request, reply) => {
    const {
      ciphertextSizeBytes,
      encryptedMetadata,
      expiryPreset = '24h',
      burnOnDownload = false,
    } = request.body ?? {};

    if (
      typeof ciphertextSizeBytes !== 'number' ||
      !Number.isInteger(ciphertextSizeBytes) ||
      ciphertextSizeBytes <= 0 ||
      ciphertextSizeBytes > MAX_CIPHERTEXT_SIZE_BYTES
    ) {
      return reply.status(400).send({
        error: 'Invalid ciphertextSizeBytes',
      });
    }

    if (
      typeof encryptedMetadata !== 'string' ||
      encryptedMetadata.trim().length === 0 ||
      encryptedMetadata.length > 8192
    ) {
      return reply.status(400).send({
        error: 'Invalid encryptedMetadata',
      });
    }

    if (!isExpiryPreset(expiryPreset)) {
      return reply.status(400).send({
        error: 'Invalid expiryPreset',
      });
    }

    if (typeof burnOnDownload !== 'boolean') {
      return reply.status(400).send({
        error: 'Invalid burnOnDownload',
      });
    }

    const shareToken = randomBytes(24).toString('base64url');
    const expiresAt = new Date(Date.now() + EXPIRY_PRESET_MS[expiryPreset]);

    await db.insert(shares).values({
      shareToken,
      status: 'pending',
      encryptedMetadata,
      ciphertextSizeBytes,
      burnOnDownload,
      expiresAt,
    });

    const putUrl = await storage.createPresignedPutUrl({
      shareToken,
      contentLength: ciphertextSizeBytes,
    });

    return reply.status(201).send({
      shareToken,
      putUrl,
      expiresAt: expiresAt.toISOString(),
    });
  });

  app.post<{ Params: { shareToken: string } }>(
    '/shares/:shareToken/complete',
    async (request, reply) => {
      const { shareToken } = request.params;

      const now = new Date();
      const updated = await db
        .update(shares)
        .set({ status: 'active' })
        .where(
          and(
            eq(shares.shareToken, shareToken),
            eq(shares.status, 'pending'),
            gt(shares.expiresAt, now),
          ),
        )
        .returning({
          shareToken: shares.shareToken,
          status: shares.status,
        });

      if (updated.length === 0) {
        const existing = await db
          .select({ expiresAt: shares.expiresAt })
          .from(shares)
          .where(eq(shares.shareToken, shareToken))
          .limit(1);

        if (existing[0] && existing[0].expiresAt <= now) {
          return reply.status(410).send({
            error: 'Share has expired',
          });
        }

        return reply.status(404).send({
          error: 'Share not found',
        });
      }

      return reply.status(200).send(updated[0]);
    },
  );

  app.get<{ Params: { shareToken: string } }>(
    '/shares/:shareToken',
    async (request, reply) => {
      const { shareToken } = request.params;

      const rows = await db
        .select({
          status: shares.status,
          encryptedMetadata: shares.encryptedMetadata,
          ciphertextSizeBytes: shares.ciphertextSizeBytes,
          burnOnDownload: shares.burnOnDownload,
          expiresAt: shares.expiresAt,
          blobDeletedAt: shares.blobDeletedAt,
        })
        .from(shares)
        .where(eq(shares.shareToken, shareToken))
        .limit(1);

      const share = rows[0];
      if (!share || share.status === 'pending') {
        return reply.status(404).send({
          error: 'Share not found',
        });
      }

      if (share.status === 'burned') {
        return reply.status(410).send({
          error: 'Share has been burned',
          code: 'SHARE_BURNED',
        });
      }

      if (share.status === 'expired' || share.expiresAt <= new Date()) {
        if (share.status === 'active') {
          await db
            .update(shares)
            .set({ status: 'expired' })
            .where(and(eq(shares.shareToken, shareToken), eq(shares.status, 'active')));
        }
        if (!share.blobDeletedAt) {
          await deleteBlobAndRecord({ db, storage, shareToken, logger: request.log });
        }
        return reply.status(410).send({
          error: 'Share has expired',
          code: 'SHARE_EXPIRED',
        });
      }

      const getUrl = await storage.createPresignedGetUrl({ shareToken });

      return reply.status(200).send({
        encryptedMetadata: share.encryptedMetadata,
        ciphertextSizeBytes: share.ciphertextSizeBytes,
        burnOnDownload: share.burnOnDownload,
        expiresAt: share.expiresAt.toISOString(),
        getUrl,
      });
    },
  );

  app.post<{ Params: { shareToken: string } }>(
    '/shares/:shareToken/burn',
    async (request, reply) => {
      const { shareToken } = request.params;
      const now = new Date();

      const updated = await db
        .update(shares)
        .set({ status: 'burned', burnedAt: now })
        .where(
          and(
            eq(shares.shareToken, shareToken),
            eq(shares.status, 'active'),
            eq(shares.burnOnDownload, true),
            gt(shares.expiresAt, now),
          ),
        )
        .returning({
          shareToken: shares.shareToken,
          status: shares.status,
        });

      if (updated.length > 0) {
        await deleteBlobAndRecord({ db, storage, shareToken, logger: request.log });
        return reply.status(200).send(updated[0]);
      }

      const existingRows = await db
        .select({
          status: shares.status,
          burnOnDownload: shares.burnOnDownload,
          expiresAt: shares.expiresAt,
        })
        .from(shares)
        .where(eq(shares.shareToken, shareToken))
        .limit(1);

      const existing = existingRows[0];
      if (!existing || existing.status === 'pending') {
        return reply.status(404).send({
          error: 'Share not found',
        });
      }

      if (existing.status === 'burned') {
        return reply.status(200).send({
          shareToken,
          status: 'burned',
        });
      }

      if (existing.status === 'expired' || existing.expiresAt <= now) {
        return reply.status(410).send({
          error: 'Share has expired',
          code: 'SHARE_EXPIRED',
        });
      }

      return reply.status(409).send({
        error: 'Share is not configured for Burn on Download',
      });
    },
  );
}
