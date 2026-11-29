import { bigint, boolean, pgEnum, pgTable, text, timestamp } from 'drizzle-orm/pg-core';

export const shareStatusEnum = pgEnum('share_status', ['pending', 'active', 'burned', 'expired']);

export const shares = pgTable('shares', {
  shareToken: text('share_token').primaryKey(),
  status: shareStatusEnum('status').notNull().default('pending'),
  encryptedMetadata: text('encrypted_metadata').notNull(),
  ciphertextSizeBytes: bigint('ciphertext_size_bytes', { mode: 'number' }).notNull(),
  burnOnDownload: boolean('burn_on_download').notNull().default(false),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  burnedAt: timestamp('burned_at', { withTimezone: true }),
  blobDeletedAt: timestamp('blob_deleted_at', { withTimezone: true }),
  ownerId: text('owner_id'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export type Share = typeof shares.$inferSelect;
export type NewShare = typeof shares.$inferInsert;
