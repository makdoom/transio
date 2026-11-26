import { useEffect, useState } from 'react';
import { Badge } from '@/components/ui/badge';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';

interface HealthStatus {
  status: 'ok' | 'error';
  database: 'connected' | 'disconnected';
}

const API_BASE_URL = import.meta.env.VITE_API_URL ?? '/api';

export default function App() {
  const [health, setHealth] = useState<HealthStatus | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;

    async function fetchHealth() {
      try {
        const response = await fetch(`${API_BASE_URL}/health`);
        const data = (await response.json()) as HealthStatus;
        if (!cancelled) {
          setHealth(data);
        }
      } catch {
        if (!cancelled) {
          setHealth({ status: 'error', database: 'disconnected' });
        }
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    }

    void fetchHealth();

    return () => {
      cancelled = true;
    };
  }, []);

  const isHealthy = health?.status === 'ok' && health.database === 'connected';

  return (
    <main className="flex min-h-screen items-center justify-center bg-background p-4">
      <Card className="w-full max-w-md">
        <CardHeader>
          <CardTitle className="text-xl">Transio</CardTitle>
          <CardDescription>
            Zero-knowledge encrypted file sharing — System Status
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          {loading ? (
            <p className="text-sm text-muted-foreground">
              Checking API and database connectivity...
            </p>
          ) : (
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant={isHealthy ? 'default' : 'destructive'}>
                API: {health?.status ?? 'error'}
              </Badge>
              <Badge variant={isHealthy ? 'secondary' : 'destructive'}>
                Database: {health?.database ?? 'disconnected'}
              </Badge>
            </div>
          )}
        </CardContent>
      </Card>
    </main>
  );
}
