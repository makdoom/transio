import { describe, expect, it } from 'vitest';
import {
  buildShareLink,
  decryptBlob,
  decryptMetadata,
  encryptBlob,
  encryptMetadata,
  generateDecryptionKey,
} from './crypto';

describe('Web Crypto E2EE module', () => {
  it('generates a base64url 256-bit Decryption Key', async () => {
    const key1 = await generateDecryptionKey();
    const key2 = await generateDecryptionKey();

    expect(key1).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(key2).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(key1).not.toBe(key2);
  });

  it('encrypts and decrypts Encrypted Blob bytes round-trip', async () => {
    const key = await generateDecryptionKey();
    const plaintext = new TextEncoder().encode('hello zero-knowledge world');

    const encrypted = await encryptBlob(plaintext, key);
    expect(encrypted).not.toEqual(plaintext);
    expect(encrypted.byteLength).toBeGreaterThan(plaintext.byteLength);

    const decrypted = await decryptBlob(encrypted, key);
    expect(new TextDecoder().decode(decrypted)).toBe('hello zero-knowledge world');
  });

  it('encrypts and decrypts Encrypted Metadata round-trip', async () => {
    const key = await generateDecryptionKey();
    const metadata = { filename: 'secret-report.pdf', mimeType: 'application/pdf' };

    const encrypted = await encryptMetadata(metadata, key);
    expect(typeof encrypted).toBe('string');
    expect(encrypted).not.toContain('secret-report.pdf');

    const decrypted = await decryptMetadata(encrypted, key);
    expect(decrypted).toEqual(metadata);
  });

  it('fails to decrypt with a wrong Decryption Key or tampered ciphertext', async () => {
    const key1 = await generateDecryptionKey();
    const key2 = await generateDecryptionKey();
    const plaintext = new TextEncoder().encode('sensitive bytes');

    const encrypted = await encryptBlob(plaintext, key1);
    await expect(decryptBlob(encrypted, key2)).rejects.toThrow();

    const tampered = new Uint8Array(encrypted);
    const lastIndex = tampered.length - 1;
    tampered[lastIndex] = (tampered[lastIndex] ?? 0) ^ 0xff;
    await expect(decryptBlob(tampered, key1)).rejects.toThrow();
  });

  it('builds a Share Link with the Decryption Key in the URL fragment', () => {
    const link = buildShareLink('abc123token', 'key-fragment-xyz', 'https://transio.app');
    expect(link).toBe('https://transio.app/s/abc123token#key-fragment-xyz');
  });
});
