import { bigint, pgEnum, pgTable, text, timestamp } from 'drizzle-orm/pg-core';

export const shareStatusEnum = pgEnum('share_status', ['pending', 'active']);

export const shares = pgTable('shares', {
  shareToken: text('share_token').primaryKey(),
  status: shareStatusEnum('status').notNull().default('pending'),
  encryptedMetadata: text('encrypted_metadata').notNull(),
  ciphertextSizeBytes: bigint('ciphertext_size_bytes', { mode: 'number' }).notNull(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  ownerId: text('owner_id'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export type Share = typeof shares.$inferSelect;
export type NewShare = typeof shares.$inferInsert;
