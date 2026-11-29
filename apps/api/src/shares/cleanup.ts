import { and, eq, inArray, isNull, lte } from 'drizzle-orm';
import type { Database } from '../db/index.js';
import { shares } from '../db/schema.js';
import type { StoragePort } from '../storage/storage-port.js';

export interface CleanupLogger {
  warn(obj: unknown, msg?: string): void;
  error(obj: unknown, msg?: string): void;
}

/**
 * Deletes an Encrypted Blob from object storage and records `blobDeletedAt` in Postgres.
 * Swallows transient storage errors so the Share state change succeeds and the sweep retries later.
 */
export async function deleteBlobAndRecord({
  db,
  storage,
  shareToken,
  logger,
}: {
  db: Database;
  storage: StoragePort;
  shareToken: string;
  logger?: CleanupLogger;
}): Promise<boolean> {
  try {
    await storage.deleteObject({ shareToken });
    await db
      .update(shares)
      .set({ blobDeletedAt: new Date() })
      .where(and(eq(shares.shareToken, shareToken), isNull(shares.blobDeletedAt)));
    return true;
  } catch (error) {
    logger?.warn({ err: error, shareToken }, 'Failed to delete Encrypted Blob from storage; will retry');
    return false;
  }
}

/**
 * Marks expired `pending`/`active` Shares as `expired` and deletes any un-deleted
 * Encrypted Blobs for `burned` or `expired` Shares.
 */
export async function runShareCleanupSweep({
  db,
  storage,
  logger,
}: {
  db: Database;
  storage: StoragePort;
  logger?: CleanupLogger;
}): Promise<{ expiredCount: number; deletedCount: number }> {
  const now = new Date();

  const expiredRows = await db
    .update(shares)
    .set({ status: 'expired' })
    .where(and(inArray(shares.status, ['pending', 'active']), lte(shares.expiresAt, now)))
    .returning({ shareToken: shares.shareToken });

  const pendingDeletes = await db
    .select({ shareToken: shares.shareToken })
    .from(shares)
    .where(and(inArray(shares.status, ['burned', 'expired']), isNull(shares.blobDeletedAt)))
    .limit(100);

  let deletedCount = 0;
  for (const row of pendingDeletes) {
    const deleted = await deleteBlobAndRecord({
      db,
      storage,
      shareToken: row.shareToken,
      logger,
    });
    if (deleted) {
      deletedCount += 1;
    }
  }

  return {
    expiredCount: expiredRows.length,
    deletedCount,
  };
}
