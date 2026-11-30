import axios from 'axios';
import { ShareError } from './shares';

export interface HealthStatus {
  status: 'ok' | 'error';
  database: 'connected' | 'disconnected';
}

export type ExpiryPreset = '1h' | '5h' | '24h' | '7d';

export interface CreateShareInput {
  ciphertextSizeBytes: number;
  encryptedMetadata: string;
  expiryPreset?: ExpiryPreset;
  burnOnDownload?: boolean;
}

export interface CreateShareResult {
  shareToken: string;
  putUrl: string;
  expiresAt: string;
}

export interface ShareDetails {
  encryptedMetadata: string;
  ciphertextSizeBytes: number;
  burnOnDownload: boolean;
  expiresAt: string;
  getUrl: string;
}

const API_TIMEOUT_MS = 15_000;
const BLOB_TRANSFER_TIMEOUT_MS = 120_000;

export interface RequestOptions {
  signal?: AbortSignal;
}

export interface TransferOptions extends RequestOptions {
  onProgress?: (percent: number) => void;
}

/**
 * Seam for browser-to-API and browser-to-object-storage Share operations.
 */
export interface ShareTransport {
  checkHealth(options?: RequestOptions): Promise<HealthStatus>;
  createShare(input: CreateShareInput): Promise<CreateShareResult>;
  uploadEncryptedBlob(
    putUrl: string,
    encryptedBlob: Uint8Array,
    onProgress?: (percent: number) => void,
  ): Promise<void>;
  completeShare(shareToken: string): Promise<void>;
  getShare(shareToken: string, options?: RequestOptions): Promise<ShareDetails>;
  burnShare(shareToken: string): Promise<void>;
  downloadEncryptedBlob(
    getUrl: string,
    expectedSizeBytes: number,
    options?: TransferOptions,
  ): Promise<ArrayBuffer>;
}

/**
 * Creates the production axios-backed ShareTransport adapter.
 */
export function createAxiosShareTransport(
  baseURL: string = import.meta.env.VITE_API_URL ?? '/api',
): ShareTransport {
  const client = axios.create({ baseURL, timeout: API_TIMEOUT_MS });

  return {
    async checkHealth(options?: RequestOptions): Promise<HealthStatus> {
      try {
        const { data } = await client.get<HealthStatus>('/health', {
          signal: options?.signal,
        });
        return data;
      } catch (error) {
        if (axios.isAxiosError<HealthStatus>(error) && error.response?.data) {
          return error.response.data;
        }
        return { status: 'error', database: 'disconnected' };
      }
    },

    async createShare(input: CreateShareInput): Promise<CreateShareResult> {
      const { data } = await client.post<CreateShareResult>('/shares', input);
      return data;
    },

    async uploadEncryptedBlob(
      putUrl: string,
      encryptedBlob: Uint8Array,
      onProgress?: (percent: number) => void,
    ): Promise<void> {
      await axios.put(putUrl, encryptedBlob, {
        headers: { 'Content-Type': 'application/octet-stream' },
        timeout: BLOB_TRANSFER_TIMEOUT_MS,
        onUploadProgress: (event) => {
          const total = event.total && event.total > 0 ? event.total : encryptedBlob.byteLength;
          if (total > 0) {
            const percent = Math.min(100, Math.round((event.loaded / total) * 100));
            onProgress?.(percent);
          }
        },
      });
    },

    async completeShare(shareToken: string): Promise<void> {
      await client.post(`/shares/${shareToken}/complete`, {});
    },

    async getShare(shareToken: string, options?: RequestOptions): Promise<ShareDetails> {
      try {
        const { data } = await client.get<ShareDetails>(`/shares/${shareToken}`, {
          signal: options?.signal,
        });
        return data;
      } catch (error) {
        if (axios.isCancel(error)) {
          throw error;
        }
        if (axios.isAxiosError(error)) {
          if (error.response?.status === 404) {
            throw new ShareError(
              'not_found',
              'This Share does not exist or has not finished uploading.',
            );
          }
          if (error.response?.status === 410) {
            const code = (error.response.data as { code?: string } | undefined)?.code;
            if (code === 'SHARE_BURNED') {
              throw new ShareError(
                'burned',
                'This Share was burned after download and is no longer available.',
              );
            }
            throw new ShareError(
              'expired',
              'This Share has expired and its Encrypted Blob has been removed.',
            );
          }
        }
        throw new ShareError('unknown', 'Unable to load this Share right now. Please try again.');
      }
    },

    async burnShare(shareToken: string): Promise<void> {
      await client.post(`/shares/${shareToken}/burn`, {});
    },

    async downloadEncryptedBlob(
      getUrl: string,
      expectedSizeBytes: number,
      options?: TransferOptions,
    ): Promise<ArrayBuffer> {
      try {
        const response = await axios.get<ArrayBuffer>(getUrl, {
          responseType: 'arraybuffer',
          timeout: BLOB_TRANSFER_TIMEOUT_MS,
          signal: options?.signal,
          onDownloadProgress: (event) => {
            const total = event.total && event.total > 0 ? event.total : expectedSizeBytes;
            if (total > 0) {
              const percent = Math.min(100, Math.round((event.loaded / total) * 100));
              options?.onProgress?.(percent);
            }
          },
        });
        return response.data;
      } catch (error) {
        if (axios.isCancel(error)) {
          throw error;
        }
        throw new ShareError(
          'download_interrupted',
          'The Encrypted Blob download was interrupted. Check your connection and try again.',
        );
      }
    },
  };
}

export const axiosShareTransport = createAxiosShareTransport();
