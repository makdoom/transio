import axios from 'axios';
import { useEffect, useState, type ChangeEvent } from 'react';
import { Badge } from '@/components/ui/badge';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { apiClient } from '@/lib/api';
import { createEncryptedShare, type CreatedShare } from '@/lib/shares';

interface HealthStatus {
  status: 'ok' | 'error';
  database: 'connected' | 'disconnected';
}

export default function App() {
  const [health, setHealth] = useState<HealthStatus | null>(null);
  const [loadingHealth, setLoadingHealth] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [shareResult, setShareResult] = useState<CreatedShare | null>(null);

  useEffect(() => {
    let cancelled = false;

    async function fetchHealth() {
      try {
        const { data } = await apiClient.get<HealthStatus>('/health');
        if (!cancelled) {
          setHealth(data);
        }
      } catch (error) {
        if (!cancelled) {
          if (axios.isAxiosError<HealthStatus>(error) && error.response?.data) {
            setHealth(error.response.data);
          } else {
            setHealth({ status: 'error', database: 'disconnected' });
          }
        }
      } finally {
        if (!cancelled) {
          setLoadingHealth(false);
        }
      }
    }

    void fetchHealth();

    return () => {
      cancelled = true;
    };
  }, []);

  async function handleFileChange(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) {
      return;
    }

    setUploading(true);
    setUploadError(null);
    setShareResult(null);

    try {
      const result = await createEncryptedShare(file);
      setShareResult(result);
    } catch (error) {
      setUploadError(error instanceof Error ? error.message : 'Failed to create encrypted share');
    } finally {
      setUploading(false);
    }
  }

  const isHealthy = health?.status === 'ok' && health.database === 'connected';

  return (
    <main className="flex min-h-screen items-center justify-center bg-background p-4">
      <Card className="w-full max-w-md">
        <CardHeader>
          <CardTitle className="text-xl">Transio</CardTitle>
          <CardDescription>
            Zero-knowledge encrypted file sharing
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <div className="flex flex-col gap-2">
            <label htmlFor="file-upload" className="text-sm font-medium">
              Choose file to share
            </label>
            <input
              id="file-upload"
              type="file"
              disabled={uploading}
              onChange={(event) => void handleFileChange(event)}
              className="block w-full text-sm file:mr-4 file:rounded-md file:border-0 file:bg-primary file:px-3 file:py-2 file:text-sm file:font-medium file:text-primary-foreground hover:file:bg-primary/90"
            />
          </div>

          {uploading && (
            <p className="text-sm text-muted-foreground">
              Encrypting and uploading...
            </p>
          )}

          {uploadError && (
            <p role="alert" className="text-sm text-destructive">
              {uploadError}
            </p>
          )}

          {shareResult && (
            <div className="flex flex-col gap-2">
              <label htmlFor="share-link" className="text-sm font-medium">
                Share Link
              </label>
              <input
                id="share-link"
                type="text"
                readOnly
                value={shareResult.shareLink}
                className="w-full rounded-md border border-input bg-muted px-3 py-2 text-xs font-mono"
              />
            </div>
          )}

          <div className="border-t border-border pt-3">
            {loadingHealth ? (
              <p className="text-xs text-muted-foreground">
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
          </div>
        </CardContent>
      </Card>
    </main>
  );
}
