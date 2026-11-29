import type {
  CreateShareInput,
  CreateShareResult,
  ExpiryPreset,
  HealthStatus,
  RequestOptions,
  ShareDetails,
  ShareTransport,
  TransferOptions,
} from '@/lib/share-transport';
import { ShareError } from '@/lib/shares';

const EXPIRY_PRESET_MS: Record<ExpiryPreset, number> = {
  '1h': 60 * 60 * 1000,
  '5h': 5 * 60 * 60 * 1000,
  '24h': 24 * 60 * 60 * 1000,
  '7d': 7 * 24 * 60 * 60 * 1000,
};

interface StoredShareRecord {
  shareToken: string;
  status: 'pending' | 'active' | 'burned' | 'expired';
  encryptedMetadata: string;
  ciphertextSizeBytes: number;
  burnOnDownload?: boolean;
  expiresAt: string;
  blob?: ArrayBuffer;
}

export interface InMemoryShareTransport extends ShareTransport {
  readonly createdPayloads: CreateShareInput[];
  readonly completedTokens: string[];
  readonly burnedTokens: string[];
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
  const burnedTokens: string[] = [];
  const uploadedUrls: string[] = [];
  const downloadedUrls: string[] = [];

  return {
    createdPayloads,
    completedTokens,
    burnedTokens,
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
      const preset = input.expiryPreset ?? '24h';
      const expiresAt = new Date(Date.now() + EXPIRY_PRESET_MS[preset]).toISOString();
      shares.set(shareToken, {
        shareToken,
        status: 'pending',
        encryptedMetadata: input.encryptedMetadata,
        ciphertextSizeBytes: input.ciphertextSizeBytes,
        burnOnDownload: input.burnOnDownload ?? false,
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
      if (!existing || existing.status === 'pending') {
        throw new ShareError(
          'not_found',
          'This Share does not exist or has not finished uploading.',
        );
      }
      if (existing.status === 'burned') {
        throw new ShareError(
          'burned',
          'This Share was burned after download and is no longer available.',
        );
      }
      if (existing.status === 'expired' || new Date(existing.expiresAt).getTime() <= Date.now()) {
        existing.status = 'expired';
        delete existing.blob;
        throw new ShareError(
          'expired',
          'This Share has expired and its Encrypted Blob has been removed.',
        );
      }
      return {
        encryptedMetadata: existing.encryptedMetadata,
        ciphertextSizeBytes: existing.ciphertextSizeBytes,
        burnOnDownload: existing.burnOnDownload ?? false,
        expiresAt: existing.expiresAt,
        getUrl: `https://storage.local/shares/${shareToken}`,
      };
    },

    async burnShare(shareToken: string): Promise<void> {
      burnedTokens.push(shareToken);
      if (overrides.burnShare) {
        return overrides.burnShare(shareToken);
      }
      const existing = shares.get(shareToken);
      if (existing && existing.status === 'active' && existing.burnOnDownload) {
        existing.status = 'burned';
        delete existing.blob;
      }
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
