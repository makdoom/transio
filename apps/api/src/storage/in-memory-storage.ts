import type { CreatePresignedPutUrlParams, StoragePort } from './storage-port.js';

export interface InMemoryStorage extends StoragePort {
  readonly issuedPutUrls: Map<string, { contentLength: number; url: string }>;
}

/**
 * In-memory StoragePort fake for local development and Vitest tests.
 */
export function createInMemoryStorage(): InMemoryStorage {
  const issuedPutUrls = new Map<string, { contentLength: number; url: string }>();

  return {
    issuedPutUrls,
    async createPresignedPutUrl({ shareToken, contentLength }: CreatePresignedPutUrlParams) {
      const url = `https://storage.local/shares/${shareToken}?contentLength=${contentLength}`;
      issuedPutUrls.set(shareToken, { contentLength, url });
      return url;
    },
  };
}
