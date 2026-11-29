const IV_LENGTH_BYTES = 12;

export interface ShareMetadata {
  filename: string;
  mimeType: string;
}

function toBase64Url(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...chunk);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function fromBase64Url(value: string): Uint8Array<ArrayBuffer> {
  const padded = value.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (value.length % 4)) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(new ArrayBuffer(binary.length));
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

/**
 * Checks whether a Decryption Key string is valid base64url encoding 32 bytes (256 bits).
 */
export function isValidDecryptionKey(decryptionKey: string): boolean {
  if (!decryptionKey || !/^[A-Za-z0-9_-]+$/.test(decryptionKey)) {
    return false;
  }
  try {
    return fromBase64Url(decryptionKey).byteLength === 32;
  } catch {
    return false;
  }
}

async function importAesGcmKey(decryptionKey: string, usages: KeyUsage[]): Promise<CryptoKey> {
  let rawKey: Uint8Array<ArrayBuffer>;
  try {
    rawKey = fromBase64Url(decryptionKey);
  } catch {
    throw new Error('Invalid Decryption Key');
  }
  if (rawKey.byteLength !== 32) {
    throw new Error('Invalid Decryption Key length');
  }
  return crypto.subtle.importKey('raw', rawKey, { name: 'AES-GCM' }, false, usages);
}

function toArrayBufferView(data: ArrayBuffer | Uint8Array): Uint8Array<ArrayBuffer> {
  const source = data instanceof Uint8Array ? data : new Uint8Array(data);
  const copy = new Uint8Array(new ArrayBuffer(source.byteLength));
  copy.set(source);
  return copy;
}

/**
 * Generates a fresh 256-bit AES-GCM Decryption Key encoded as base64url.
 */
export async function generateDecryptionKey(): Promise<string> {
  const key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, true, [
    'encrypt',
    'decrypt',
  ]);
  const exported = await crypto.subtle.exportKey('raw', key);
  return toBase64Url(new Uint8Array(exported));
}

/**
 * Encrypts file bytes into an Encrypted Blob (12-byte IV || AES-GCM ciphertext).
 */
export async function encryptBlob(
  data: ArrayBuffer | Uint8Array,
  decryptionKey: string,
): Promise<Uint8Array<ArrayBuffer>> {
  const key = await importAesGcmKey(decryptionKey, ['encrypt']);
  const iv = crypto.getRandomValues(new Uint8Array(new ArrayBuffer(IV_LENGTH_BYTES)));
  const ciphertext = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    key,
    toArrayBufferView(data),
  );

  const encryptedBlob = new Uint8Array(new ArrayBuffer(IV_LENGTH_BYTES + ciphertext.byteLength));
  encryptedBlob.set(iv, 0);
  encryptedBlob.set(new Uint8Array(ciphertext), IV_LENGTH_BYTES);
  return encryptedBlob;
}

/**
 * Decrypts an Encrypted Blob (12-byte IV || AES-GCM ciphertext) back into plaintext bytes.
 */
export async function decryptBlob(
  encryptedBlob: ArrayBuffer | Uint8Array,
  decryptionKey: string,
): Promise<Uint8Array<ArrayBuffer>> {
  const bytes = toArrayBufferView(encryptedBlob);
  if (bytes.byteLength <= IV_LENGTH_BYTES) {
    throw new Error('Invalid Encrypted Blob');
  }

  const key = await importAesGcmKey(decryptionKey, ['decrypt']);
  const iv = bytes.slice(0, IV_LENGTH_BYTES);
  const ciphertext = bytes.slice(IV_LENGTH_BYTES);
  const plaintext = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, ciphertext);
  return new Uint8Array(plaintext);
}

/**
 * Encrypts file metadata ({ filename, mimeType }) using AES-GCM.
 */
export async function encryptMetadata(
  metadata: ShareMetadata,
  decryptionKey: string,
): Promise<string> {
  const encoded = new TextEncoder().encode(JSON.stringify(metadata));
  const encrypted = await encryptBlob(encoded, decryptionKey);
  return toBase64Url(encrypted);
}

/**
 * Decrypts Encrypted Metadata back into { filename, mimeType }.
 */
export async function decryptMetadata(
  encryptedMetadata: string,
  decryptionKey: string,
): Promise<ShareMetadata> {
  const encryptedBytes = fromBase64Url(encryptedMetadata);
  const plaintext = await decryptBlob(encryptedBytes, decryptionKey);
  const parsed: unknown = JSON.parse(new TextDecoder().decode(plaintext));
  if (
    typeof parsed !== 'object' ||
    parsed === null ||
    typeof (parsed as Record<string, unknown>).filename !== 'string' ||
    typeof (parsed as Record<string, unknown>).mimeType !== 'string'
  ) {
    throw new Error('Invalid Encrypted Metadata');
  }
  const record = parsed as Record<string, string>;
  return {
    filename: record.filename ?? '',
    mimeType: record.mimeType ?? 'application/octet-stream',
  };
}

/**
 * Builds the full Share Link with the Decryption Key in the URL fragment.
 */
export function buildShareLink(
  shareToken: string,
  decryptionKey: string,
  origin: string = window.location.origin,
): string {
  return `${origin}/s/${shareToken}#${decryptionKey}`;
}
