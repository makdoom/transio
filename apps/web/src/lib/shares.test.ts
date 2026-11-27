import { describe, expect, it } from 'vitest';
import { createInMemoryShareTransport } from '@/test/in-memory-share-transport';
import {
  createEncryptedShare,
  downloadAndDecryptShare,
  fetchShareDetails,
  parseShareLocation,
  ShareError,
} from './shares';

describe('Share orchestration via ShareTransport', () => {
  it('encrypts, uploads, completes, fetches, and decrypts a Share round-trip through ShareTransport', async () => {
    const transport = createInMemoryShareTransport();
    const file = new File(['zero-knowledge payload'], 'report.txt', { type: 'text/plain' });

    const created = await createEncryptedShare(file, { transport });
    const parsed = parseShareLocation(
      new URL(created.shareLink).pathname,
      new URL(created.shareLink).hash,
    );

    expect(parsed).not.toBeNull();
    expect(transport.createdPayloads[0]?.encryptedMetadata).not.toContain('report.txt');
    expect(transport.completedTokens).toEqual([created.shareToken]);

    const details = await fetchShareDetails(created.shareToken, transport);
    const decrypted = await downloadAndDecryptShare(details, parsed!.decryptionKey, { transport });

    expect(decrypted.filename).toBe('report.txt');
    expect(decrypted.mimeType).toBe('text/plain');
    expect(new TextDecoder().decode(decrypted.data)).toBe('zero-knowledge payload');
  });

  it('surfaces ShareError codes for missing Share, expired Share, missing key, and interrupted download', async () => {
    const transport = createInMemoryShareTransport();

    await expect(fetchShareDetails('unknown-token', transport)).rejects.toMatchObject({
      code: 'not_found',
    });

    transport.seedShare({
      shareToken: 'expired-token',
      status: 'active',
      encryptedMetadata: 'iv:meta',
      ciphertextSizeBytes: 64,
      expiresAt: new Date(Date.now() - 1000).toISOString(),
    });
    await expect(fetchShareDetails('expired-token', transport)).rejects.toMatchObject({
      code: 'expired',
    });

    transport.seedShare({
      shareToken: 'active-no-blob',
      status: 'active',
      encryptedMetadata: 'iv:meta',
      ciphertextSizeBytes: 64,
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
    });
    const details = await fetchShareDetails('active-no-blob', transport);

    await expect(downloadAndDecryptShare(details, '', { transport })).rejects.toBeInstanceOf(
      ShareError,
    );
    await expect(downloadAndDecryptShare(details, '', { transport })).rejects.toMatchObject({
      code: 'missing_key',
    });

    await expect(
      downloadAndDecryptShare(details, 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA', {
        transport,
      }),
    ).rejects.toMatchObject({
      code: 'download_interrupted',
    });
  });
});
