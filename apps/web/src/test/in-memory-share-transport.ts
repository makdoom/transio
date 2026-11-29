import type {
  CreateShareInput,
  CreateShareResult,
  HealthStatus,
  RequestOptions,
  ShareDetails,
  ShareTransport,
  TransferOptions,
} from '@/lib/share-transport';
import { ShareError } from '@/lib/shares';

interface StoredShareRecord {
  shareToken: string;
  status: 'pending' | 'active';
  encryptedMetadata: string;
  ciphertextSizeBytes: number;
  expiresAt: string;
  blob?: ArrayBuffer;
}

export interface InMemoryShareTransport extends ShareTransport {
  readonly createdPayloads: CreateShareInput[];
  readonly completedTokens: string[];
  readonly uploadedUrls: string[];
  readonly downloadedUrls: string[];
  seedShare(record: StoredShareRecord): void;
}

/**
 * In-memory ShareTransport adapter for fast, spy-free tests.
 */
export function createInMemoryShareTransport(
  overrides: Partial<ShareTransport> = {},
): InMemoryShareTransport {
  const shares = new Map<string, StoredShareRecord>();
  let sequence = 0;

  const createdPayloads: CreateShareInput[] = [];
  const completedTokens: string[] = [];
  const uploadedUrls: string[] = [];
  const downloadedUrls: string[] = [];

  return {
    createdPayloads,
    completedTokens,
    uploadedUrls,
    downloadedUrls,

    seedShare(record: StoredShareRecord) {
      shares.set(record.shareToken, record);
    },

    async checkHealth(options?: RequestOptions): Promise<HealthStatus> {
      if (overrides.checkHealth) {
        return overrides.checkHealth(options);
      }
      return { status: 'ok', database: 'connected' };
    },

    async createShare(input: CreateShareInput): Promise<CreateShareResult> {
      createdPayloads.push(input);
      if (overrides.createShare) {
        return overrides.createShare(input);
      }
      sequence += 1;
      const shareToken = `tok_mem_${sequence}_1234567890`;
      const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
      shares.set(shareToken, {
        shareToken,
        status: 'pending',
        encryptedMetadata: input.encryptedMetadata,
        ciphertextSizeBytes: input.ciphertextSizeBytes,
        expiresAt,
      });
      return {
        shareToken,
        putUrl: `https://storage.local/shares/${shareToken}`,
        expiresAt,
      };
    },

    async uploadEncryptedBlob(
      putUrl: string,
      encryptedBlob: Uint8Array,
      onProgress?: (percent: number) => void,
    ): Promise<void> {
      uploadedUrls.push(putUrl);
      if (overrides.uploadEncryptedBlob) {
        return overrides.uploadEncryptedBlob(putUrl, encryptedBlob, onProgress);
      }
      const shareToken = putUrl.split('/').pop() ?? '';
      const existing = shares.get(shareToken);
      if (existing) {
        existing.blob = encryptedBlob.slice().buffer;
      }
      onProgress?.(100);
    },

    async completeShare(shareToken: string): Promise<void> {
      completedTokens.push(shareToken);
      if (overrides.completeShare) {
        return overrides.completeShare(shareToken);
      }
      const existing = shares.get(shareToken);
      if (!existing) {
        throw new ShareError('not_found', 'Share not found');
      }
      existing.status = 'active';
    },

    async getShare(shareToken: string, options?: RequestOptions): Promise<ShareDetails> {
      if (overrides.getShare) {
        return overrides.getShare(shareToken, options);
      }
      const existing = shares.get(shareToken);
      if (!existing || existing.status !== 'active') {
        throw new ShareError(
          'not_found',
          'This Share does not exist or has not finished uploading.',
        );
      }
      if (new Date(existing.expiresAt).getTime() <= Date.now()) {
        throw new ShareError(
          'expired',
          'This Share has expired. Shares are automatically removed after 24 hours.',
        );
      }
      return {
        encryptedMetadata: existing.encryptedMetadata,
        ciphertextSizeBytes: existing.ciphertextSizeBytes,
        expiresAt: existing.expiresAt,
        getUrl: `https://storage.local/shares/${shareToken}`,
      };
    },

    async downloadEncryptedBlob(
      getUrl: string,
      expectedSizeBytes: number,
      options?: TransferOptions,
    ): Promise<ArrayBuffer> {
      downloadedUrls.push(getUrl);
      if (overrides.downloadEncryptedBlob) {
        return overrides.downloadEncryptedBlob(getUrl, expectedSizeBytes, options);
      }
      const shareToken = getUrl.split('/').pop() ?? '';
      const existing = shares.get(shareToken);
      if (!existing?.blob) {
        throw new ShareError(
          'download_interrupted',
          'The Encrypted Blob download was interrupted. Check your connection and try again.',
        );
      }
      options?.onProgress?.(100);
      return existing.blob;
    },
  };
}
