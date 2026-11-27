import { randomBytes } from 'node:crypto';
import { and, eq, gt } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import type { Database } from '../db/index.js';
import { shares } from '../db/schema.js';
import type { StoragePort } from '../storage/storage-port.js';

const SHARE_TTL_MS = 24 * 60 * 60 * 1000;
const MAX_CIPHERTEXT_SIZE_BYTES = 100 * 1024 * 1024 + 1024; // 100 MB + encryption overhead

interface CreateShareBody {
  ciphertextSizeBytes?: unknown;
  encryptedMetadata?: unknown;
}

/**
 * Registers Share lifecycle routes (`POST /shares`, `POST /shares/:token/complete`, `GET /shares/:token`).
 */
export function registerShareRoutes(
  app: FastifyInstance,
  { db, storage }: { db: Database; storage: StoragePort },
) {
  app.post<{ Body: CreateShareBody }>('/shares', async (request, reply) => {
    const { ciphertextSizeBytes, encryptedMetadata } = request.body ?? {};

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

    const shareToken = randomBytes(24).toString('base64url');
    const expiresAt = new Date(Date.now() + SHARE_TTL_MS);

    await db.insert(shares).values({
      shareToken,
      status: 'pending',
      encryptedMetadata,
      ciphertextSizeBytes,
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
          expiresAt: shares.expiresAt,
        })
        .from(shares)
        .where(eq(shares.shareToken, shareToken))
        .limit(1);

      const share = rows[0];
      if (!share || share.status !== 'active') {
        return reply.status(404).send({
          error: 'Share not found',
        });
      }

      if (share.expiresAt <= new Date()) {
        return reply.status(410).send({
          error: 'Share has expired',
        });
      }

      const getUrl = await storage.createPresignedGetUrl({ shareToken });

      return reply.status(200).send({
        encryptedMetadata: share.encryptedMetadata,
        ciphertextSizeBytes: share.ciphertextSizeBytes,
        expiresAt: share.expiresAt.toISOString(),
        getUrl,
      });
    },
  );
}
