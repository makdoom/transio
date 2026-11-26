import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import axios, { AxiosError, AxiosHeaders } from 'axios';
import { afterEach, describe, expect, it, vi } from 'vitest';
import App from './App';
import { apiClient } from './lib/api';
import { decryptMetadata } from './lib/crypto';

describe('App health status', () => {
  afterEach(() => {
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
});
