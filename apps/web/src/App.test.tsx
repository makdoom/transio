import { render, screen } from '@testing-library/react';
import { AxiosError, AxiosHeaders } from 'axios';
import { afterEach, describe, expect, it, vi } from 'vitest';
import App from './App';
import { apiClient } from './lib/api';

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
