import { render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import App from './App';

describe('App health status', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('displays connected API and database status when /api/health succeeds', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ status: 'ok', database: 'connected' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
      ),
    );

    render(<App />);

    expect(await screen.findByText(/api: ok/i)).toBeInTheDocument();
    expect(screen.getByText(/database: connected/i)).toBeInTheDocument();
  });

  it('displays an error status when /api/health fails', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ status: 'error', database: 'disconnected' }), {
          status: 503,
          headers: { 'Content-Type': 'application/json' },
        }),
      ),
    );

    render(<App />);

    expect(await screen.findByText(/api: error/i)).toBeInTheDocument();
    expect(screen.getByText(/database: disconnected/i)).toBeInTheDocument();
  });
});
