import axios from 'axios';
import { apiClient } from './api';
import {
  buildShareLink,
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
