import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import axios, { AxiosError, AxiosHeaders } from 'axios';
import { afterEach, describe, expect, it, vi } from 'vitest';
import App from './App';
import { apiClient } from './lib/api';
import {
  decryptMetadata,
  encryptBlob,
  encryptMetadata,
  generateDecryptionKey,
} from './lib/crypto';

describe('App health status', () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('displays connected API and database status when /health succeeds', async () => {
    vi.spyOn(apiClient, 'get').mockResolvedValue({
      data: { status: 'ok', database: 'connected' },
    });

    render(<App />);

    expect(await screen.findByText(/api: ok/i)).toBeInTheDocument();
    expect(screen.getByText(/database: connected/i)).toBeInTheDocument();
  });

  it('displays an error status when /health fails', async () => {
    const error = new AxiosError('Service Unavailable', 'ERR_BAD_RESPONSE', undefined, undefined, {
      status: 503,
      statusText: 'Service Unavailable',
      headers: {},
      config: { headers: new AxiosHeaders() },
      data: { status: 'error', database: 'disconnected' },
    });

    vi.spyOn(apiClient, 'get').mockRejectedValue(error);

    render(<App />);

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

    vi.spyOn(apiClient, 'get').mockResolvedValue({
      data: { status: 'ok', database: 'connected' },
    });

    const postSpy = vi.spyOn(apiClient, 'post').mockImplementation(async (url) => {
      if (url === '/shares') {
        return {
          data: {
            shareToken: 'tok_e2ee_1234567890',
            putUrl: 'https://storage.local/shares/tok_e2ee_1234567890',
            expiresAt: '2026-11-27T23:00:00.000Z',
          },
        };
      }
      if (url === '/shares/tok_e2ee_1234567890/complete') {
        return {
          data: {
            shareToken: 'tok_e2ee_1234567890',
            status: 'active',
          },
        };
      }
      throw new Error(`Unexpected POST ${url}`);
    });

    const putSpy = vi.spyOn(axios, 'put').mockResolvedValue({ status: 200 });

    render(<App />);

    const fileInput = await screen.findByLabelText(/choose file/i);
    const file = new File(['top secret content'], 'notes.txt', { type: 'text/plain' });
    await user.upload(fileInput, file);

    const shareLinkInput = await screen.findByLabelText(/share link/i);
    const shareLink = (shareLinkInput as HTMLInputElement).value;

    expect(shareLink).toMatch(/\/s\/tok_e2ee_1234567890#[A-Za-z0-9_-]{43}$/);
    const decryptionKey = shareLink.split('#')[1] ?? '';

    await waitFor(() => {
      expect(postSpy).toHaveBeenCalledWith('/shares', expect.objectContaining({
        ciphertextSizeBytes: expect.any(Number),
        encryptedMetadata: expect.any(String),
      }));
    });

    const createPayload = postSpy.mock.calls[0]?.[1] as {
      ciphertextSizeBytes: number;
      encryptedMetadata: string;
    };
    expect(createPayload.encryptedMetadata).not.toContain('notes.txt');
    const decryptedMetadata = await decryptMetadata(createPayload.encryptedMetadata, decryptionKey);
    expect(decryptedMetadata).toEqual({ filename: 'notes.txt', mimeType: 'text/plain' });

    expect(putSpy).toHaveBeenCalledWith(
      'https://storage.local/shares/tok_e2ee_1234567890',
      expect.any(Uint8Array),
      expect.objectContaining({
        headers: { 'Content-Type': 'application/octet-stream' },
      }),
    );
    expect(postSpy).toHaveBeenCalledWith('/shares/tok_e2ee_1234567890/complete');
  });

  it('rejects empty (0-byte) and over-100 MB files with a clear validation error without uploading', async () => {
    const user = userEvent.setup();

    vi.spyOn(apiClient, 'get').mockResolvedValue({
      data: { status: 'ok', database: 'connected' },
    });
    const postSpy = vi.spyOn(apiClient, 'post');
    const putSpy = vi.spyOn(axios, 'put');

    render(<App />);

    const fileInput = await screen.findByLabelText(/choose file/i);
    const emptyFile = new File([], 'empty.txt', { type: 'text/plain' });
    await user.upload(fileInput, emptyFile);

    expect(await screen.findByRole('alert')).toHaveTextContent(/empty|0 bytes/i);
    expect(postSpy).not.toHaveBeenCalled();
    expect(putSpy).not.toHaveBeenCalled();

    const oversizedFile = new File(['x'], 'huge.bin', { type: 'application/octet-stream' });
    Object.defineProperty(oversizedFile, 'size', { value: 100 * 1024 * 1024 + 1 });
    await user.upload(fileInput, oversizedFile);

    expect(await screen.findByRole('alert')).toHaveTextContent(/100 mb/i);
    expect(postSpy).not.toHaveBeenCalled();
    expect(putSpy).not.toHaveBeenCalled();
  });

  it('displays live upload progress while transferring the Encrypted Blob to R2', async () => {
    const user = userEvent.setup();

    vi.spyOn(apiClient, 'get').mockResolvedValue({
      data: { status: 'ok', database: 'connected' },
    });

    vi.spyOn(apiClient, 'post').mockImplementation(async (url) => {
      if (url === '/shares') {
        return {
          data: {
            shareToken: 'tok_progress_123456',
            putUrl: 'https://storage.local/shares/tok_progress_123456',
            expiresAt: '2026-11-27T23:00:00.000Z',
          },
        };
      }
      if (url === '/shares/tok_progress_123456/complete') {
        return { data: { shareToken: 'tok_progress_123456', status: 'active' } };
      }
      throw new Error(`Unexpected POST ${url}`);
    });

    let resolvePut!: (value: { status: number }) => void;
    vi.spyOn(axios, 'put').mockImplementation(async (_url, _data, config) => {
      config?.onUploadProgress?.({
        loaded: 45,
        total: 100,
        bytes: 45,
        lengthComputable: true,
      } as never);
      return new Promise((resolve) => {
        resolvePut = resolve;
      });
    });

    render(<App />);

    const fileInput = await screen.findByLabelText(/choose file/i);
    const file = new File(['progress payload'], 'report.pdf', { type: 'application/pdf' });
    await user.upload(fileInput, file);

    const progressbar = await screen.findByRole('progressbar');
    expect(progressbar).toHaveAttribute('aria-valuenow', '45');
    expect(screen.getByText(/45%/)).toBeInTheDocument();

    resolvePut({ status: 200 });
    expect(await screen.findByLabelText(/share link/i)).toBeInTheDocument();
  });

  it('displays 24-hour expiry and copies the Share Link with confirmation', async () => {
    const user = userEvent.setup();
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    });

    vi.spyOn(apiClient, 'get').mockResolvedValue({
      data: { status: 'ok', database: 'connected' },
    });
    vi.spyOn(apiClient, 'post').mockImplementation(async (url) => {
      if (url === '/shares') {
        return {
          data: {
            shareToken: 'tok_copy_1234567890',
            putUrl: 'https://storage.local/shares/tok_copy_1234567890',
            expiresAt: '2026-11-28T21:00:00.000Z',
          },
        };
      }
      if (url === '/shares/tok_copy_1234567890/complete') {
        return { data: { shareToken: 'tok_copy_1234567890', status: 'active' } };
      }
      throw new Error(`Unexpected POST ${url}`);
    });
    vi.spyOn(axios, 'put').mockResolvedValue({ status: 200 });

    render(<App />);

    const fileInput = await screen.findByLabelText(/choose file/i);
    await user.upload(fileInput, new File(['hello'], 'hello.txt', { type: 'text/plain' }));

    const shareLinkInput = (await screen.findByLabelText(/share link/i)) as HTMLInputElement;
    const expectedTime = new Intl.DateTimeFormat(undefined, {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date('2026-11-28T21:00:00.000Z'));
    expect(screen.getByText(/expires in 24 hours/i)).toBeInTheDocument();
    expect(screen.getByText(new RegExp(expectedTime.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')))).toBeInTheDocument();

    const copyButton = screen.getByRole('button', { name: /copy share link/i });
    await user.click(copyButton);

    expect(writeText).toHaveBeenCalledWith(shareLinkInput.value);
    expect(await screen.findByRole('button', { name: /copied/i })).toBeInTheDocument();
  });

  it('renders a local scannable QR code encoding the full Share Link with #fragment and makes no external requests', async () => {
    const user = userEvent.setup();
    const fetchSpy = vi.spyOn(globalThis, 'fetch');

    vi.spyOn(apiClient, 'get').mockResolvedValue({
      data: { status: 'ok', database: 'connected' },
    });
    vi.spyOn(apiClient, 'post').mockImplementation(async (url) => {
      if (url === '/shares') {
        return {
          data: {
            shareToken: 'tok_qr_1234567890',
            putUrl: 'https://storage.local/shares/tok_qr_1234567890',
            expiresAt: '2026-11-28T21:00:00.000Z',
          },
        };
      }
      if (url === '/shares/tok_qr_1234567890/complete') {
        return { data: { shareToken: 'tok_qr_1234567890', status: 'active' } };
      }
      throw new Error(`Unexpected POST ${url}`);
    });
    vi.spyOn(axios, 'put').mockResolvedValue({ status: 200 });

    render(<App />);

    const fileInput = await screen.findByLabelText(/choose file/i);
    await user.upload(fileInput, new File(['qr payload'], 'secret.txt', { type: 'text/plain' }));

    const shareLinkInput = (await screen.findByLabelText(/share link/i)) as HTMLInputElement;
    const shareLink = shareLinkInput.value;
    expect(shareLink).toMatch(/\/s\/tok_qr_1234567890#[A-Za-z0-9_-]{43}$/);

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

    const expiresAt = new Date(Date.now() + 2 * 60 * 60 * 1000 + 30 * 60 * 1000).toISOString();

    vi.spyOn(apiClient, 'get').mockImplementation(async (url) => {
      if (url === '/health') {
        return { data: { status: 'ok', database: 'connected' } };
      }
      if (url === '/shares/tok_recipient_123456') {
        return {
          data: {
            encryptedMetadata,
            ciphertextSizeBytes: encryptedBlob.byteLength,
            expiresAt,
            getUrl: 'https://storage.local/shares/tok_recipient_123456',
          },
        };
      }
      throw new Error(`Unexpected GET ${url}`);
    });

    const axiosGetSpy = vi.spyOn(axios, 'get').mockImplementation(async (_url, config) => {
      config?.onDownloadProgress?.({
        loaded: encryptedBlob.byteLength,
        total: encryptedBlob.byteLength,
        bytes: encryptedBlob.byteLength,
        lengthComputable: true,
      });
      return { data: encryptedBlob.buffer };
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
      render(<App />);

      const downloadButton = await screen.findByRole('button', { name: /download & decrypt/i });
      expect(screen.getByText(new RegExp(`${encryptedBlob.byteLength}\\s*B`, 'i'))).toBeInTheDocument();
      expect(screen.getByText(/2h (29|30)m remaining/i)).toBeInTheDocument();
      expect(axiosGetSpy).not.toHaveBeenCalled();

      await user.click(downloadButton);

      await waitFor(() => {
        expect(axiosGetSpy).toHaveBeenCalledWith(
          'https://storage.local/shares/tok_recipient_123456',
          expect.objectContaining({
            responseType: 'arraybuffer',
            onDownloadProgress: expect.any(Function),
          }),
        );
      });

      expect(await screen.findByText('confidential.txt')).toBeInTheDocument();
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
    window.history.replaceState({}, '', '/s/tok_missing_123456#somekey');

    vi.spyOn(apiClient, 'get').mockImplementation(async (url) => {
      if (url === '/health') {
        return { data: { status: 'ok', database: 'connected' } };
      }
      if (url === '/shares/tok_missing_123456') {
        throw new AxiosError('Not Found', 'ERR_BAD_REQUEST', undefined, undefined, {
          status: 404,
          statusText: 'Not Found',
          headers: {},
          config: { headers: new AxiosHeaders() },
          data: { error: 'Share not found' },
        });
      }
      throw new Error(`Unexpected GET ${url}`);
    });

    render(<App />);

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(/share not found/i);
    expect(alert).toHaveTextContent(/does not exist|not finished uploading/i);
    expect(screen.queryByRole('button', { name: /download & decrypt/i })).not.toBeInTheDocument();
  });

  it('shows a distinct error state when the Share has expired (410)', async () => {
    window.history.replaceState({}, '', '/s/tok_expired_123456#somekey');

    vi.spyOn(apiClient, 'get').mockImplementation(async (url) => {
      if (url === '/health') {
        return { data: { status: 'ok', database: 'connected' } };
      }
      if (url === '/shares/tok_expired_123456') {
        throw new AxiosError('Gone', 'ERR_BAD_REQUEST', undefined, undefined, {
          status: 410,
          statusText: 'Gone',
          headers: {},
          config: { headers: new AxiosHeaders() },
          data: { error: 'Share has expired' },
        });
      }
      throw new Error(`Unexpected GET ${url}`);
    });

    render(<App />);

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(/share has expired/i);
    expect(alert).toHaveTextContent(/24 hours/i);
    expect(screen.queryByRole('button', { name: /download & decrypt/i })).not.toBeInTheDocument();
  });

  it('shows a distinct error state when the URL #fragment Decryption Key is missing', async () => {
    window.history.replaceState({}, '', '/s/tok_nokey_123456');

    vi.spyOn(apiClient, 'get').mockImplementation(async (url) => {
      if (url === '/health') {
        return { data: { status: 'ok', database: 'connected' } };
      }
      if (url === '/shares/tok_nokey_123456') {
        return {
          data: {
            encryptedMetadata: 'iv:meta',
            ciphertextSizeBytes: 512,
            expiresAt: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
            getUrl: 'https://storage.local/shares/tok_nokey_123456',
          },
        };
      }
      throw new Error(`Unexpected GET ${url}`);
    });

    render(<App />);

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(/missing decryption key/i);
    expect(alert).toHaveTextContent(/#fragment/i);
    expect(screen.queryByRole('button', { name: /download & decrypt/i })).not.toBeInTheDocument();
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

    vi.spyOn(apiClient, 'get').mockImplementation(async (url) => {
      if (url === '/health') {
        return { data: { status: 'ok', database: 'connected' } };
      }
      if (url === '/shares/tok_wrongkey_123456') {
        return {
          data: {
            encryptedMetadata,
            ciphertextSizeBytes: encryptedBlob.byteLength,
            expiresAt: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
            getUrl: 'https://storage.local/shares/tok_wrongkey_123456',
          },
        };
      }
      throw new Error(`Unexpected GET ${url}`);
    });

    vi.spyOn(axios, 'get').mockResolvedValue({ data: encryptedBlob.buffer });

    render(<App />);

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

    vi.spyOn(apiClient, 'get').mockImplementation(async (url) => {
      if (url === '/health') {
        return { data: { status: 'ok', database: 'connected' } };
      }
      if (url === '/shares/tok_retry_123456') {
        return {
          data: {
            encryptedMetadata,
            ciphertextSizeBytes: encryptedBlob.byteLength,
            expiresAt: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
            getUrl: 'https://storage.local/shares/tok_retry_123456',
          },
        };
      }
      throw new Error(`Unexpected GET ${url}`);
    });

    const axiosGetSpy = vi
      .spyOn(axios, 'get')
      .mockRejectedValueOnce(new Error('Network Error'))
      .mockResolvedValueOnce({ data: encryptedBlob.buffer });

    const originalCreateObjectUrl = URL.createObjectURL;
    const originalRevokeObjectUrl = URL.revokeObjectURL;
    URL.createObjectURL = vi.fn().mockReturnValue('blob:https://transio.local/retried');
    URL.revokeObjectURL = vi.fn();
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});

    try {
      render(<App />);

      const downloadButton = await screen.findByRole('button', { name: /download & decrypt/i });
      await user.click(downloadButton);

      const alert = await screen.findByRole('alert');
      expect(alert).toHaveTextContent(/download interrupted/i);

      const retryButton = screen.getByRole('button', { name: /retry download/i });
      await user.click(retryButton);

      expect(await screen.findByText('retry.txt')).toBeInTheDocument();
      expect(axiosGetSpy).toHaveBeenCalledTimes(2);
    } finally {
      URL.createObjectURL = originalCreateObjectUrl;
      URL.revokeObjectURL = originalRevokeObjectUrl;
    }
  });
});
