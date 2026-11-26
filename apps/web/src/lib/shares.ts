import axios from 'axios';
import { apiClient } from './api';
import {
  buildShareLink,
  encryptBlob,
  encryptMetadata,
  generateDecryptionKey,
} from './crypto';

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

/**
 * Encrypts a file client-side, creates a pending Share, uploads the Encrypted Blob
 * directly to object storage, activates the Share, and returns the Share Link.
 */
export async function createEncryptedShare(file: File): Promise<CreatedShare> {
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

  await axios.put(created.putUrl, encryptedBlob, {
    headers: { 'Content-Type': 'application/octet-stream' },
  });

  await apiClient.post(`/shares/${created.shareToken}/complete`);

  return {
    shareToken: created.shareToken,
    shareLink: buildShareLink(created.shareToken, decryptionKey),
    expiresAt: created.expiresAt,
  };
}
