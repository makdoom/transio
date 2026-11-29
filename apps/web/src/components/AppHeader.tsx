import { Lock } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Badge } from '@/components/ui/badge';
import type { HealthStatus, ShareTransport } from '@/lib/share-transport';

interface AppHeaderProps {
  transport: ShareTransport;
}

/**
 * Top bar displaying the Transio mark and isolated API/database health badges.
 */
export function AppHeader({ transport }: AppHeaderProps) {
  const [health, setHealth] = useState<HealthStatus | null>(null);
  const [loadingHealth, setLoadingHealth] = useState(true);

  useEffect(() => {
    const controller = new AbortController();

    async function fetchHealth() {
      try {
        const data = await transport.checkHealth({ signal: controller.signal });
        if (!controller.signal.aborted) {
          setHealth(data);
        }
      } catch {
        if (!controller.signal.aborted) {
          setHealth({ status: 'error', database: 'disconnected' });
        }
      } finally {
        if (!controller.signal.aborted) {
          setLoadingHealth(false);
        }
      }
    }

    void fetchHealth();

    return () => {
      controller.abort();
    };
  }, [transport]);

  const isHealthy = health?.status === 'ok' && health.database === 'connected';

  return (
    <header className="flex h-14 items-center justify-between border-b border-border px-6 sm:px-10">
      <div className="flex items-center gap-2.5">
        <Lock className="h-4 w-4 text-primary" aria-hidden="true" />
        <span className="text-sm font-semibold tracking-wider uppercase">Transio</span>
      </div>

      <div className="flex items-center gap-2">
        {loadingHealth ? (
          <span className="text-xs text-muted-foreground">
            Checking API and database connectivity...
          </span>
        ) : (
          <>
            <Badge
              variant={isHealthy ? 'secondary' : 'destructive'}
              className="font-mono text-[11px] font-normal tabular-nums"
            >
              API: {health?.status ?? 'error'}
            </Badge>
            <Badge
              variant={isHealthy ? 'secondary' : 'destructive'}
              className="font-mono text-[11px] font-normal tabular-nums"
            >
              Database: {health?.database ?? 'disconnected'}
            </Badge>
          </>
        )}
      </div>
    </header>
  );
}
