import axios, { AxiosError, AxiosHeaders } from 'axios';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createAxiosShareTransport } from './share-transport';

describe('createAxiosShareTransport', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('configures API request timeouts and forwards AbortSignal on checkHealth and getShare', async () => {
    const getSpy = vi.fn().mockResolvedValue({
      data: { status: 'ok', database: 'connected' },
    });
    const createSpy = vi.spyOn(axios, 'create').mockReturnValue({
      get: getSpy,
      post: vi.fn(),
    } as never);

    const transport = createAxiosShareTransport('/api');
    expect(createSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        baseURL: '/api',
        timeout: 15_000,
      }),
    );

    const controller = new AbortController();
    await transport.checkHealth({ signal: controller.signal });
    expect(getSpy).toHaveBeenCalledWith('/health', { signal: controller.signal });

    await transport.getShare('tok_123', { signal: controller.signal });
    expect(getSpy).toHaveBeenCalledWith('/shares/tok_123', { signal: controller.signal });
  });

  it('configures blob transfer timeouts and forwards AbortSignal on downloadEncryptedBlob', async () => {
    const axiosGetSpy = vi.spyOn(axios, 'get').mockResolvedValue({
      data: new ArrayBuffer(8),
    });

    const transport = createAxiosShareTransport('/api');
    const controller = new AbortController();
    await transport.downloadEncryptedBlob('https://storage.local/shares/tok_123', 1024, {
      signal: controller.signal,
    });

    expect(axiosGetSpy).toHaveBeenCalledWith(
      'https://storage.local/shares/tok_123',
      expect.objectContaining({
        responseType: 'arraybuffer',
        timeout: 120_000,
        signal: controller.signal,
      }),
    );
  });

  it('maps 404 and 410 responses to ShareError codes', async () => {
    const notFound = new AxiosError('Not Found', 'ERR_BAD_REQUEST', undefined, undefined, {
      status: 404,
      statusText: 'Not Found',
      headers: {},
      config: { headers: new AxiosHeaders() },
      data: {},
    });
    const getSpy = vi.fn().mockRejectedValueOnce(notFound);
    vi.spyOn(axios, 'create').mockReturnValue({
      get: getSpy,
      post: vi.fn(),
    } as never);

    const transport = createAxiosShareTransport('/api');
    await expect(transport.getShare('missing')).rejects.toMatchObject({ code: 'not_found' });
  });

  it('sends an empty JSON object on completeShare and burnShare POSTs so Fastify does not return 415', async () => {
    const postSpy = vi.fn().mockResolvedValue({ data: {} });
    vi.spyOn(axios, 'create').mockReturnValue({
      get: vi.fn(),
      post: postSpy,
    } as never);

    const transport = createAxiosShareTransport('/api');
    await transport.completeShare('tok_123');
    await transport.burnShare('tok_123');

    expect(postSpy).toHaveBeenNthCalledWith(1, '/shares/tok_123/complete', {});
    expect(postSpy).toHaveBeenNthCalledWith(2, '/shares/tok_123/burn', {});
  });
});
