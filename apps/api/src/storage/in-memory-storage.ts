import type {
  CreatePresignedGetUrlParams,
  CreatePresignedPutUrlParams,
  DeleteObjectParams,
  StoragePort,
} from './storage-port.js';

export interface InMemoryStorage extends StoragePort {
  readonly issuedPutUrls: Map<string, { contentLength: number; url: string }>;
  readonly issuedGetUrls: Map<string, string>;
  readonly deletedObjects: string[];
}

/**
 * In-memory StoragePort fake for local development and Vitest tests.
 */
export function createInMemoryStorage(): InMemoryStorage {
  const issuedPutUrls = new Map<string, { contentLength: number; url: string }>();
  const issuedGetUrls = new Map<string, string>();
  const deletedObjects: string[] = [];

  return {
    issuedPutUrls,
    issuedGetUrls,
    deletedObjects,
    async createPresignedPutUrl({ shareToken, contentLength }: CreatePresignedPutUrlParams) {
      const url = `https://storage.local/shares/${shareToken}?contentLength=${contentLength}`;
      issuedPutUrls.set(shareToken, { contentLength, url });
      return url;
    },
    async createPresignedGetUrl({ shareToken }: CreatePresignedGetUrlParams) {
      const url = `https://storage.local/shares/${shareToken}`;
      issuedGetUrls.set(shareToken, url);
      return url;
    },
    async deleteObject({ shareToken }: DeleteObjectParams) {
      deletedObjects.push(shareToken);
    },
  };
}
