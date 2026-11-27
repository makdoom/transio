import axios from 'axios';
import { ShareError } from './shares';

export interface HealthStatus {
  status: 'ok' | 'error';
  database: 'connected' | 'disconnected';
}

export interface CreateShareInput {
  ciphertextSizeBytes: number;
  encryptedMetadata: string;
}

export interface CreateShareResult {
  shareToken: string;
  putUrl: string;
  expiresAt: string;
}

export interface ShareDetails {
  encryptedMetadata: string;
  ciphertextSizeBytes: number;
  expiresAt: string;
  getUrl: string;
}

/**
 * Seam for browser-to-API and browser-to-object-storage Share operations.
 */
export interface ShareTransport {
  checkHealth(): Promise<HealthStatus>;
  createShare(input: CreateShareInput): Promise<CreateShareResult>;
  uploadEncryptedBlob(
    putUrl: string,
    encryptedBlob: Uint8Array,
    onProgress?: (percent: number) => void,
  ): Promise<void>;
  completeShare(shareToken: string): Promise<void>;
  getShare(shareToken: string): Promise<ShareDetails>;
  downloadEncryptedBlob(
    getUrl: string,
    expectedSizeBytes: number,
    onProgress?: (percent: number) => void,
  ): Promise<ArrayBuffer>;
}

/**
 * Creates the production axios-backed ShareTransport adapter.
 */
export function createAxiosShareTransport(
  baseURL: string = import.meta.env.VITE_API_URL ?? '/api',
): ShareTransport {
  const client = axios.create({ baseURL });

  return {
    async checkHealth(): Promise<HealthStatus> {
      try {
        const { data } = await client.get<HealthStatus>('/health');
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
      await client.post(`/shares/${shareToken}/complete`);
    },

    async getShare(shareToken: string): Promise<ShareDetails> {
      try {
        const { data } = await client.get<ShareDetails>(`/shares/${shareToken}`);
        return data;
      } catch (error) {
        if (axios.isAxiosError(error)) {
          if (error.response?.status === 404) {
            throw new ShareError(
              'not_found',
              'This Share does not exist or has not finished uploading.',
            );
          }
          if (error.response?.status === 410) {
            throw new ShareError(
              'expired',
              'This Share has expired. Shares are automatically removed after 24 hours.',
            );
          }
        }
        throw new ShareError('unknown', 'Unable to load this Share right now. Please try again.');
      }
    },

    async downloadEncryptedBlob(
      getUrl: string,
      expectedSizeBytes: number,
      onProgress?: (percent: number) => void,
    ): Promise<ArrayBuffer> {
      try {
        const response = await axios.get<ArrayBuffer>(getUrl, {
          responseType: 'arraybuffer',
          onDownloadProgress: (event) => {
            const total = event.total && event.total > 0 ? event.total : expectedSizeBytes;
            if (total > 0) {
              const percent = Math.min(100, Math.round((event.loaded / total) * 100));
              onProgress?.(percent);
            }
          },
        });
        return response.data;
      } catch {
        throw new ShareError(
          'download_interrupted',
          'The Encrypted Blob download was interrupted. Check your connection and try again.',
        );
      }
    },
  };
}

export const axiosShareTransport = createAxiosShareTransport();
