import axios from 'axios';
import { apiClient } from './api';
import {
  buildShareLink,
  decryptBlob,
  decryptMetadata,
  encryptBlob,
  encryptMetadata,
  generateDecryptionKey,
} from './crypto';

export const MAX_FILE_SIZE_BYTES = 100 * 1024 * 1024;

interface CreateShareResponse {
  shareToken: string;
  putUrl: string;
  expiresAt: string;
}

export interface CreatedShare {
  shareToken: string;
  shareLink: string;
  expiresAt: string;
}

export function validateShareFile(file: File): string | null {
  if (file.size <= 0) {
    return 'Cannot share an empty (0 bytes) file.';
  }
  if (file.size > MAX_FILE_SIZE_BYTES) {
    return 'File exceeds the 100 MB limit.';
  }
  return null;
}

async function readFileAsArrayBuffer(file: File): Promise<ArrayBuffer> {
  if (typeof file.arrayBuffer === 'function') {
    return file.arrayBuffer();
  }

  return new Promise<ArrayBuffer>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as ArrayBuffer);
    reader.onerror = () => reject(reader.error ?? new Error('Failed to read file'));
    reader.readAsArrayBuffer(file);
  });
}

export type CreateShareStage = 'encrypting' | 'uploading' | 'completing';

export interface CreateShareOptions {
  onStageChange?: (stage: CreateShareStage) => void;
  onProgress?: (percent: number) => void;
}

/**
 * Encrypts a file client-side, creates a pending Share, uploads the Encrypted Blob
 * directly to object storage, activates the Share, and returns the Share Link.
 */
export async function createEncryptedShare(
  file: File,
  options?: CreateShareOptions,
): Promise<CreatedShare> {
  const validationError = validateShareFile(file);
  if (validationError) {
    throw new Error(validationError);
  }

  options?.onStageChange?.('encrypting');
  const decryptionKey = await generateDecryptionKey();
  const fileBuffer = await readFileAsArrayBuffer(file);

  const [encryptedBlob, encryptedMetadata] = await Promise.all([
    encryptBlob(fileBuffer, decryptionKey),
    encryptMetadata(
      {
        filename: file.name,
        mimeType: file.type || 'application/octet-stream',
      },
      decryptionKey,
    ),
  ]);

  const { data: created } = await apiClient.post<CreateShareResponse>('/shares', {
    ciphertextSizeBytes: encryptedBlob.byteLength,
    encryptedMetadata,
  });

  options?.onStageChange?.('uploading');
  options?.onProgress?.(0);

  await axios.put(created.putUrl, encryptedBlob, {
    headers: { 'Content-Type': 'application/octet-stream' },
    onUploadProgress: (event) => {
      const total = event.total && event.total > 0 ? event.total : encryptedBlob.byteLength;
      if (total > 0) {
        const percent = Math.min(100, Math.round((event.loaded / total) * 100));
        options?.onProgress?.(percent);
      }
    },
  });

  options?.onProgress?.(100);
  options?.onStageChange?.('completing');

  await apiClient.post(`/shares/${created.shareToken}/complete`);

  return {
    shareToken: created.shareToken,
    shareLink: buildShareLink(created.shareToken, decryptionKey),
    expiresAt: created.expiresAt,
  };
}

export interface ShareDetails {
  encryptedMetadata: string;
  ciphertextSizeBytes: number;
  expiresAt: string;
  getUrl: string;
}

export interface DecryptedShareFile {
  filename: string;
  mimeType: string;
  data: Uint8Array<ArrayBuffer>;
}

export type DownloadShareStage = 'downloading' | 'decrypting';

export interface DownloadShareOptions {
  onStageChange?: (stage: DownloadShareStage) => void;
  onProgress?: (percent: number) => void;
}

export interface ParsedShareLocation {
  shareToken: string;
  decryptionKey: string;
}

/**
 * Parses `/s/:shareToken#decryptionKey` from a URL pathname and hash.
 */
export function parseShareLocation(pathname: string, hash: string): ParsedShareLocation | null {
  const match = /^\/s\/([^/]+)\/?$/.exec(pathname);
  if (!match?.[1]) {
    return null;
  }
  const shareToken = decodeURIComponent(match[1]);
  const decryptionKey = hash.startsWith('#') ? hash.slice(1) : hash;
  return { shareToken, decryptionKey };
}

export type ShareErrorCode =
  | 'not_found'
  | 'expired'
  | 'missing_key'
  | 'download_interrupted'
  | 'decryption_failed'
  | 'unknown';

/**
 * Typed error representing Share lifecycle, download, or decryption failures.
 */
export class ShareError extends Error {
  readonly code: ShareErrorCode;

  constructor(code: ShareErrorCode, message: string) {
    super(message);
    this.name = 'ShareError';
    this.code = code;
  }
}

/**
 * Normalizes an unknown error into a ShareError.
 */
export function toShareError(err: unknown): ShareError {
  if (err instanceof ShareError) {
    return err;
  }
  if (err instanceof Error) {
    return new ShareError('unknown', err.message);
  }
  return new ShareError('unknown', 'Unable to load this Share.');
}

/**
 * Fetches non-sensitive Share details and presigned GET URL without downloading the Encrypted Blob.
 */
export async function fetchShareDetails(shareToken: string): Promise<ShareDetails> {
  try {
    const { data } = await apiClient.get<ShareDetails>(`/shares/${shareToken}`);
    return data;
  } catch (err) {
    if (axios.isAxiosError(err)) {
      if (err.response?.status === 404) {
        throw new ShareError(
          'not_found',
          'This Share does not exist or has not finished uploading.',
        );
      }
      if (err.response?.status === 410) {
        throw new ShareError(
          'expired',
          'This Share has expired. Shares are automatically removed after 24 hours.',
        );
      }
    }
    throw new ShareError('unknown', 'Unable to load this Share right now. Please try again.');
  }
}

/**
 * Fetches the Encrypted Blob from object storage and decrypts both metadata and file bytes locally.
 */
export async function downloadAndDecryptShare(
  details: ShareDetails,
  decryptionKey: string,
  options?: DownloadShareOptions,
): Promise<DecryptedShareFile> {
  if (!decryptionKey) {
    throw new ShareError(
      'missing_key',
      'Missing Decryption Key in the URL #fragment. Ask the sender for the complete Share Link.',
    );
  }

  options?.onStageChange?.('downloading');
  options?.onProgress?.(0);

  let encryptedData: ArrayBuffer;
  try {
    const response = await axios.get<ArrayBuffer>(details.getUrl, {
      responseType: 'arraybuffer',
      onDownloadProgress: (event) => {
        const total = event.total && event.total > 0 ? event.total : details.ciphertextSizeBytes;
        if (total > 0) {
          const percent = Math.min(100, Math.round((event.loaded / total) * 100));
          options?.onProgress?.(percent);
        }
      },
    });
    encryptedData = response.data;
  } catch {
    throw new ShareError(
      'download_interrupted',
      'The Encrypted Blob download was interrupted. Check your connection and try again.',
    );
  }

  options?.onProgress?.(100);
  options?.onStageChange?.('decrypting');

  try {
    const [metadata, data] = await Promise.all([
      decryptMetadata(details.encryptedMetadata, decryptionKey),
      decryptBlob(encryptedData, decryptionKey),
    ]);

    return {
      filename: metadata.filename,
      mimeType: metadata.mimeType || 'application/octet-stream',
      data,
    };
  } catch {
    throw new ShareError(
      'decryption_failed',
      'Decryption failed. The Decryption Key in the URL #fragment may be wrong or the Encrypted Blob is corrupted.',
    );
  }
}

/**
 * Triggers a browser file save for the decrypted bytes using the original filename and MIME type.
 */
export function triggerBrowserDownload(file: DecryptedShareFile): void {
  const blob = new Blob([file.data], { type: file.mimeType || 'application/octet-stream' });
  const objectUrl = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = objectUrl;
  anchor.download = file.filename;
  anchor.style.display = 'none';
  document.body.appendChild(anchor);
  try {
    anchor.click();
  } finally {
    document.body.removeChild(anchor);
    URL.revokeObjectURL(objectUrl);
  }
}
