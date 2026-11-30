import { act, cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import App from './App';
import { ErrorBoundary } from './components/ErrorBoundary';
import {
  decryptMetadata,
  encryptBlob,
  encryptMetadata,
  generateDecryptionKey,
} from './lib/crypto';
import { ShareError } from './lib/shares';
import { createInMemoryShareTransport } from './test/in-memory-share-transport';

describe('App health status', () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('displays connected API and database status when /health succeeds', async () => {
    const transport = createInMemoryShareTransport();

    render(<App transport={transport} />);

    expect(await screen.findByText(/api: ok/i)).toBeInTheDocument();
    expect(screen.getByText(/database: connected/i)).toBeInTheDocument();
  });

  it('displays an error status when /health fails', async () => {
    const transport = createInMemoryShareTransport({
      checkHealth: async () => ({ status: 'error', database: 'disconnected' }),
    });

    render(<App transport={transport} />);

    expect(await screen.findByText(/api: error/i)).toBeInTheDocument();
    expect(screen.getByText(/database: disconnected/i)).toBeInTheDocument();
  });
});

describe('Sender Share creation', () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('encrypts a selected file, uploads to presigned PUT URL, completes Share, and displays Share Link with #fragment', async () => {
    const user = userEvent.setup();
    const transport = createInMemoryShareTransport();

    render(<App transport={transport} />);

    const fileInput = await screen.findByLabelText(/choose file/i);
    const file = new File(['top secret content'], 'notes.txt', { type: 'text/plain' });
    await user.upload(fileInput, file);

    const shareLinkInput = await screen.findByLabelText(/share link/i);
    const shareLink = (shareLinkInput as HTMLInputElement).value;

    expect(shareLink).toMatch(/\/s\/tok_mem_1_1234567890#[A-Za-z0-9_-]{43}$/);
    const decryptionKey = shareLink.split('#')[1] ?? '';

    const createPayload = transport.createdPayloads[0];
    expect(createPayload).toBeDefined();
    expect(createPayload?.encryptedMetadata).not.toContain('notes.txt');
    const decryptedMetadata = await decryptMetadata(
      createPayload!.encryptedMetadata,
      decryptionKey,
    );
    expect(decryptedMetadata).toEqual({ filename: 'notes.txt', mimeType: 'text/plain' });

    expect(transport.uploadedUrls).toEqual(['https://storage.local/shares/tok_mem_1_1234567890']);
    expect(transport.completedTokens).toEqual(['tok_mem_1_1234567890']);
  });

  it('lets the sender choose an expiry preset (1h, 5h, 24h, 7d) and Burn on Download before uploading', async () => {
    const user = userEvent.setup();
    const transport = createInMemoryShareTransport();

    render(<App transport={transport} />);

    const fiveHoursOption = await screen.findByRole('radio', { name: /5 hours/i });
    await user.click(fiveHoursOption);

    const burnToggle = screen.getByRole('switch', { name: /burn (on|after) download/i });
    await user.click(burnToggle);

    const fileInput = screen.getByLabelText(/choose file/i);
    const file = new File(['burnable content'], 'secret.txt', { type: 'text/plain' });
    await user.upload(fileInput, file);

    await screen.findByLabelText(/share link/i);
    expect(transport.createdPayloads[0]).toMatchObject({
      expiryPreset: '5h',
      burnOnDownload: true,
    });
    expect(screen.getByText(/expires in 5 hours/i)).toBeInTheDocument();
    expect(screen.getByText(/burn on download/i)).toBeInTheDocument();
  });

  it('rejects empty (0-byte) and over-100 MB files with a clear validation error without uploading', async () => {
    const user = userEvent.setup();
    const transport = createInMemoryShareTransport();

    render(<App transport={transport} />);

    const fileInput = await screen.findByLabelText(/choose file/i);
    const emptyFile = new File([], 'empty.txt', { type: 'text/plain' });
    await user.upload(fileInput, emptyFile);

    expect(await screen.findByRole('alert')).toHaveTextContent(/empty|0 bytes/i);
    expect(transport.createdPayloads).toHaveLength(0);
    expect(transport.uploadedUrls).toHaveLength(0);

    const oversizedFile = new File(['x'], 'huge.bin', { type: 'application/octet-stream' });
    Object.defineProperty(oversizedFile, 'size', { value: 100 * 1024 * 1024 + 1 });
    await user.upload(fileInput, oversizedFile);

    expect(await screen.findByRole('alert')).toHaveTextContent(/100 mb/i);
    expect(transport.createdPayloads).toHaveLength(0);
    expect(transport.uploadedUrls).toHaveLength(0);
  });

  it('displays live upload progress while transferring the Encrypted Blob to R2', async () => {
    const user = userEvent.setup();
    let resolveUpload!: () => void;
    const transport = createInMemoryShareTransport({
      uploadEncryptedBlob: async (_putUrl, _blob, onProgress) => {
        onProgress?.(45);
        return new Promise((resolve) => {
          resolveUpload = resolve;
        });
      },
    });

    render(<App transport={transport} />);

    const fileInput = await screen.findByLabelText(/choose file/i);
    const file = new File(['progress payload'], 'report.pdf', { type: 'application/pdf' });
    await user.upload(fileInput, file);

    const progressbar = await screen.findByRole('progressbar');
    expect(progressbar).toHaveAttribute('aria-valuenow', '45');
    expect(screen.getByText(/45%/)).toBeInTheDocument();

    resolveUpload();
    expect(await screen.findByLabelText(/share link/i)).toBeInTheDocument();
  });

  it('displays 24-hour expiry and copies the Share Link with confirmation', async () => {
    const user = userEvent.setup();
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    });

    const fixedExpiresAt = '2026-11-28T21:00:00.000Z';
    const transport = createInMemoryShareTransport({
      createShare: async () => ({
        shareToken: 'tok_copy_1234567890',
        putUrl: 'https://storage.local/shares/tok_copy_1234567890',
        expiresAt: fixedExpiresAt,
      }),
      completeShare: async () => {},
    });

    render(<App transport={transport} />);

    const fileInput = await screen.findByLabelText(/choose file/i);
    await user.upload(fileInput, new File(['hello'], 'hello.txt', { type: 'text/plain' }));

    const shareLinkInput = (await screen.findByLabelText(/share link/i)) as HTMLInputElement;
    const expectedTime = new Intl.DateTimeFormat(undefined, {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(fixedExpiresAt));
    expect(screen.getByText(/expires in 24 hours/i)).toBeInTheDocument();
    expect(
      screen.getByText(new RegExp(expectedTime.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))),
    ).toBeInTheDocument();

    const copyButton = screen.getByRole('button', { name: /copy share link/i });
    await user.click(copyButton);

    expect(writeText).toHaveBeenCalledWith(shareLinkInput.value);
    expect(await screen.findByRole('button', { name: /copied/i })).toBeInTheDocument();
  });

  it('renders a local scannable QR code encoding the full Share Link with #fragment and makes no external requests', async () => {
    const user = userEvent.setup();
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const transport = createInMemoryShareTransport();

    render(<App transport={transport} />);

    const fileInput = await screen.findByLabelText(/choose file/i);
    await user.upload(fileInput, new File(['qr payload'], 'secret.txt', { type: 'text/plain' }));

    const shareLinkInput = (await screen.findByLabelText(/share link/i)) as HTMLInputElement;
    const shareLink = shareLinkInput.value;
    expect(shareLink).toMatch(/\/s\/tok_mem_1_1234567890#[A-Za-z0-9_-]{43}$/);

    const qrCode = screen.getByRole('img', { name: /share qr code/i });
    expect(qrCode.tagName.toLowerCase()).toBe('svg');
    expect(qrCode).toHaveAttribute('data-qr-value', shareLink);
    expect(qrCode.querySelector('path')?.getAttribute('d')).toBeTruthy();
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});

describe('Recipient Share Page & Download + Decrypt', () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    window.history.replaceState({}, '', '/');
  });

  it('displays encrypted size and remaining time without auto-downloading, then downloads and decrypts on click', async () => {
    const user = userEvent.setup();
    const key = await generateDecryptionKey();
    const plaintext = new TextEncoder().encode('hello decrypted world');
    const encryptedBlob = await encryptBlob(plaintext, key);
    const encryptedMetadata = await encryptMetadata(
      { filename: 'confidential.txt', mimeType: 'text/plain' },
      key,
    );

    window.history.replaceState({}, '', `/s/tok_recipient_123456#${key}`);

    const transport = createInMemoryShareTransport();
    transport.seedShare({
      shareToken: 'tok_recipient_123456',
      status: 'active',
      encryptedMetadata,
      ciphertextSizeBytes: encryptedBlob.byteLength,
      expiresAt: new Date(Date.now() + 2 * 60 * 60 * 1000 + 30 * 60 * 1000).toISOString(),
      blob: encryptedBlob.buffer,
    });

    const originalCreateObjectUrl = URL.createObjectURL;
    const originalRevokeObjectUrl = URL.revokeObjectURL;
    const createObjectUrlSpy = vi.fn().mockReturnValue('blob:https://transio.local/decrypted-file');
    const revokeObjectUrlSpy = vi.fn();
    URL.createObjectURL = createObjectUrlSpy;
    URL.revokeObjectURL = revokeObjectUrlSpy;
    const anchorClickSpy = vi
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(() => {});

    try {
      render(<App transport={transport} />);

      const downloadButton = await screen.findByRole('button', { name: /download & decrypt/i });
      expect(screen.getByText(new RegExp(`${encryptedBlob.byteLength}\\s*B`, 'i'))).toBeInTheDocument();
      expect(screen.getByText(/2h (29|30)m \d+s remaining/i)).toBeInTheDocument();
      expect(transport.downloadedUrls).toHaveLength(0);

      await user.click(downloadButton);

      expect(await screen.findByText('confidential.txt')).toBeInTheDocument();
      expect(transport.downloadedUrls).toEqual(['https://storage.local/shares/tok_recipient_123456']);
      expect(createObjectUrlSpy).toHaveBeenCalledTimes(1);
      const savedBlob = createObjectUrlSpy.mock.calls[0]?.[0] as Blob;
      expect(savedBlob).toBeInstanceOf(Blob);
      expect(savedBlob.type).toBe('text/plain');
      expect(anchorClickSpy).toHaveBeenCalledTimes(1);
      expect(revokeObjectUrlSpy).toHaveBeenCalledWith('blob:https://transio.local/decrypted-file');
    } finally {
      URL.createObjectURL = originalCreateObjectUrl;
      URL.revokeObjectURL = originalRevokeObjectUrl;
    }
  });

  it('shows a distinct error state when the Share is missing or incomplete (404)', async () => {
    const validKey = await generateDecryptionKey();
    window.history.replaceState({}, '', `/s/tok_missing_123456#${validKey}`);
    const transport = createInMemoryShareTransport();

    render(<App transport={transport} />);

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(/share not found/i);
    expect(alert).toHaveTextContent(/does not exist|not finished uploading/i);
    expect(screen.queryByRole('button', { name: /download & decrypt/i })).not.toBeInTheDocument();
  });

  it('shows a distinct error state when the Share has expired (410)', async () => {
    const validKey = await generateDecryptionKey();
    window.history.replaceState({}, '', `/s/tok_expired_123456#${validKey}`);
    const transport = createInMemoryShareTransport();
    transport.seedShare({
      shareToken: 'tok_expired_123456',
      status: 'active',
      encryptedMetadata: 'iv:meta',
      ciphertextSizeBytes: 512,
      expiresAt: new Date(Date.now() - 1000).toISOString(),
    });

    render(<App transport={transport} />);

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(/share has expired/i);
    expect(alert).toHaveTextContent(/encrypted blob has been removed/i);
    expect(screen.queryByRole('button', { name: /download & decrypt/i })).not.toBeInTheDocument();
  });

  it('shows a distinct error state when the URL #fragment Decryption Key is missing without fetching Share details', async () => {
    window.history.replaceState({}, '', '/s/tok_nokey_123456');
    const getShareSpy = vi.fn();
    const transport = createInMemoryShareTransport({
      getShare: getShareSpy,
    });

    render(<App transport={transport} />);

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(/missing decryption key/i);
    expect(alert).toHaveTextContent(/#fragment/i);
    expect(getShareSpy).not.toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: /download & decrypt/i })).not.toBeInTheDocument();
  });

  it('shows a decryption failure state immediately when the URL #fragment Decryption Key is malformed without fetching Share details', async () => {
    window.history.replaceState({}, '', '/s/tok_badkey_123456#corrupted-short-key');
    const getShareSpy = vi.fn();
    const transport = createInMemoryShareTransport({
      getShare: getShareSpy,
    });

    render(<App transport={transport} />);

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(/decryption failed/i);
    expect(getShareSpy).not.toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: /download & decrypt/i })).not.toBeInTheDocument();
  });

  it('aborts in-flight checkHealth and getShare requests on unmount', async () => {
    const validKey = await generateDecryptionKey();
    window.history.replaceState({}, '', `/s/tok_abort_123456#${validKey}`);

    let healthSignal: AbortSignal | undefined;
    let shareSignal: AbortSignal | undefined;
    const transport = createInMemoryShareTransport({
      checkHealth: (options) => {
        healthSignal = options?.signal;
        return new Promise(() => {});
      },
      getShare: (_token, options) => {
        shareSignal = options?.signal;
        return new Promise(() => {});
      },
    });

    const { unmount } = render(<App transport={transport} />);

    expect(healthSignal?.aborted).toBe(false);
    expect(shareSignal?.aborted).toBe(false);

    unmount();

    expect(healthSignal?.aborted).toBe(true);
    expect(shareSignal?.aborted).toBe(true);
  });

  it('shows a distinct decryption failure error when the Decryption Key is wrong or ciphertext is corrupted', async () => {
    const user = userEvent.setup();
    const correctKey = await generateDecryptionKey();
    const wrongKey = await generateDecryptionKey();
    const encryptedBlob = await encryptBlob(new TextEncoder().encode('secret'), correctKey);
    const encryptedMetadata = await encryptMetadata(
      { filename: 'secret.txt', mimeType: 'text/plain' },
      correctKey,
    );

    window.history.replaceState({}, '', `/s/tok_wrongkey_123456#${wrongKey}`);
    const transport = createInMemoryShareTransport();
    transport.seedShare({
      shareToken: 'tok_wrongkey_123456',
      status: 'active',
      encryptedMetadata,
      ciphertextSizeBytes: encryptedBlob.byteLength,
      expiresAt: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
      blob: encryptedBlob.buffer,
    });

    render(<App transport={transport} />);

    const downloadButton = await screen.findByRole('button', { name: /download & decrypt/i });
    await user.click(downloadButton);

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(/decryption failed/i);
    expect(alert).toHaveTextContent(/wrong|corrupted/i);
  });

  it('surfaces a retryable error state when Encrypted Blob download is interrupted', async () => {
    const user = userEvent.setup();
    const key = await generateDecryptionKey();
    const plaintext = new TextEncoder().encode('retryable payload');
    const encryptedBlob = await encryptBlob(plaintext, key);
    const encryptedMetadata = await encryptMetadata(
      { filename: 'retry.txt', mimeType: 'text/plain' },
      key,
    );

    window.history.replaceState({}, '', `/s/tok_retry_123456#${key}`);

    let attempt = 0;
    const transport = createInMemoryShareTransport({
      downloadEncryptedBlob: async (_url, _size, options) => {
        attempt += 1;
        if (attempt === 1) {
          throw new ShareError(
            'download_interrupted',
            'The Encrypted Blob download was interrupted. Check your connection and try again.',
          );
        }
        options?.onProgress?.(100);
        return encryptedBlob.buffer;
      },
    });
    transport.seedShare({
      shareToken: 'tok_retry_123456',
      status: 'active',
      encryptedMetadata,
      ciphertextSizeBytes: encryptedBlob.byteLength,
      expiresAt: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
    });

    const originalCreateObjectUrl = URL.createObjectURL;
    const originalRevokeObjectUrl = URL.revokeObjectURL;
    URL.createObjectURL = vi.fn().mockReturnValue('blob:https://transio.local/retried');
    URL.revokeObjectURL = vi.fn();
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});

    try {
      render(<App transport={transport} />);

      const downloadButton = await screen.findByRole('button', { name: /download & decrypt/i });
      await user.click(downloadButton);

      const alert = await screen.findByRole('alert');
      expect(alert).toHaveTextContent(/download interrupted/i);

      const retryButton = screen.getByRole('button', { name: /retry download/i });
      await user.click(retryButton);

      expect(await screen.findByText('retry.txt')).toBeInTheDocument();
      expect(transport.downloadedUrls).toHaveLength(2);
    } finally {
      URL.createObjectURL = originalCreateObjectUrl;
      URL.revokeObjectURL = originalRevokeObjectUrl;
    }
  });

  it('shows a Burn on Download notice, burns the Share after decryption, and shows burned state on revisit', async () => {
    const user = userEvent.setup();
    const decryptionKey = await generateDecryptionKey();
    const plaintext = new TextEncoder().encode('burn-after-reading');
    const encryptedBlob = await encryptBlob(plaintext.buffer, decryptionKey);
    const encryptedMetadata = await encryptMetadata(
      { filename: 'one-time.txt', mimeType: 'text/plain' },
      decryptionKey,
    );

    window.history.pushState({}, '', `/s/tok_burn_123456#${decryptionKey}`);

    const transport = createInMemoryShareTransport();
    transport.seedShare({
      shareToken: 'tok_burn_123456',
      status: 'active',
      encryptedMetadata,
      ciphertextSizeBytes: encryptedBlob.byteLength,
      burnOnDownload: true,
      expiresAt: new Date(Date.now() + 5 * 60 * 60 * 1000).toISOString(),
      blob: encryptedBlob.slice().buffer,
    });

    const originalCreateObjectUrl = URL.createObjectURL;
    const originalRevokeObjectUrl = URL.revokeObjectURL;
    URL.createObjectURL = vi.fn().mockReturnValue('blob:https://transio.local/burned');
    URL.revokeObjectURL = vi.fn();
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});

    try {
      render(<App transport={transport} />);

      expect(await screen.findByText(/burn on download is enabled/i)).toBeInTheDocument();

      await user.click(screen.getByRole('button', { name: /download & decrypt/i }));

      expect(await screen.findByText('one-time.txt')).toBeInTheDocument();
      expect(screen.getByText(/this share has been burned/i)).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /download again/i })).not.toBeInTheDocument();
      expect(transport.burnedTokens).toEqual(['tok_burn_123456']);

      cleanup();
      render(<App transport={transport} />);

      const alert = await screen.findByRole('alert');
      expect(alert).toHaveTextContent(/this share was burned/i);
    } finally {
      URL.createObjectURL = originalCreateObjectUrl;
      URL.revokeObjectURL = originalRevokeObjectUrl;
    }
  });

  it('ticks the expiry countdown on the recipient page and transitions to expired when time runs out', async () => {
    const baseNow = new Date('2026-11-30T12:00:00.000Z').getTime();
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(baseNow);

    try {
      const key = await generateDecryptionKey();
      const encryptedBlob = await encryptBlob(new TextEncoder().encode('hello'), key);
      const encryptedMetadata = await encryptMetadata(
        { filename: 'timer.txt', mimeType: 'text/plain' },
        key,
      );

      window.history.replaceState({}, '', `/s/tok_timer_123456#${key}`);

      const transport = createInMemoryShareTransport();
      transport.seedShare({
        shareToken: 'tok_timer_123456',
        status: 'active',
        encryptedMetadata,
        ciphertextSizeBytes: encryptedBlob.byteLength,
        expiresAt: new Date(baseNow + 2 * 60 * 1000).toISOString(),
        blob: encryptedBlob.buffer,
      });

      render(<App transport={transport} />);

      await screen.findByRole('button', { name: /download & decrypt/i });
      expect(screen.getByText(/2m 0s remaining/i)).toBeInTheDocument();

      await act(async () => {
        await vi.advanceTimersByTimeAsync(65_000);
      });

      expect(screen.getByText(/55s remaining/i)).toBeInTheDocument();

      await act(async () => {
        await vi.advanceTimersByTimeAsync(60_000);
      });

      const alert = await screen.findByRole('alert');
      expect(alert).toHaveTextContent(/this share has expired/i);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('ErrorBoundary', () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('catches unexpected render errors and displays a recovery fallback', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});

    function BrokenChild(): never {
      throw new Error('Unexpected render failure');
    }

    render(
      <ErrorBoundary>
        <BrokenChild />
      </ErrorBoundary>,
    );

    expect(screen.getByRole('alert')).toHaveTextContent(/something went wrong/i);
    expect(screen.getByRole('button', { name: /reload/i })).toBeInTheDocument();
  });
});
