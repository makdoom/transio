import axios from 'axios';
import {
  AlertCircle,
  Check,
  Clock,
  Copy,
  Lock,
  RotateCcw,
  Upload,
} from 'lucide-react';
import { useEffect, useRef, useState, type ChangeEvent, type DragEvent } from 'react';
import { RecipientShareView } from '@/components/RecipientShareView';
import { ShareQrCode } from '@/components/ShareQrCode';
import { Badge } from '@/components/ui/badge';
import { apiClient } from '@/lib/api';
import {
  createEncryptedShare,
  parseShareLocation,
  validateShareFile,
  type CreatedShare,
  type CreateShareStage,
} from '@/lib/shares';

interface HealthStatus {
  status: 'ok' | 'error';
  database: 'connected' | 'disconnected';
}

function formatExpiryTimestamp(isoString: string): string | null {
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) {
    return null;
  }
  return new Intl.DateTimeFormat(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(date);
}

const STAGE_LABELS: Record<CreateShareStage, string> = {
  encrypting: 'Encrypting locally with AES-GCM...',
  uploading: 'Uploading Encrypted Blob...',
  completing: 'Activating Share...',
};

export default function App() {
  const [health, setHealth] = useState<HealthStatus | null>(null);
  const [loadingHealth, setLoadingHealth] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [stage, setStage] = useState<CreateShareStage | null>(null);
  const [uploadProgress, setUploadProgress] = useState<number>(0);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [shareResult, setShareResult] = useState<CreatedShare | null>(null);
  const [copied, setCopied] = useState(false);
  const [dragging, setDragging] = useState(false);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) {
        clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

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

  async function processFile(file: File) {
    const validationError = validateShareFile(file);
    if (validationError) {
      setUploadError(validationError);
      setShareResult(null);
      return;
    }

    setUploading(true);
    setStage('encrypting');
    setUploadProgress(0);
    setUploadError(null);
    setShareResult(null);
    setCopied(false);

    try {
      const result = await createEncryptedShare(file, {
        onStageChange: setStage,
        onProgress: setUploadProgress,
      });
      setShareResult(result);
    } catch (error) {
      setUploadError(
        error instanceof Error ? error.message : 'Failed to create encrypted share',
      );
    } finally {
      setUploading(false);
      setStage(null);
    }
  }

  async function handleFileChange(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) {
      return;
    }
    await processFile(file);
  }

  function handleDragOver(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    if (!uploading) {
      setDragging(true);
    }
  }

  function handleDragLeave() {
    setDragging(false);
  }

  async function handleDrop(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    setDragging(false);
    if (uploading) {
      return;
    }
    const file = event.dataTransfer.files?.[0];
    if (file) {
      await processFile(file);
    }
  }

  async function handleCopyLink() {
    if (!shareResult) {
      return;
    }
    try {
      await navigator.clipboard.writeText(shareResult.shareLink);
      setCopied(true);
      if (copyTimerRef.current) {
        clearTimeout(copyTimerRef.current);
      }
      copyTimerRef.current = setTimeout(() => {
        setCopied(false);
      }, 2000);
    } catch {
      setUploadError('Could not copy Share Link to clipboard.');
    }
  }

  function handleReset() {
    if (copyTimerRef.current) {
      clearTimeout(copyTimerRef.current);
    }
    setShareResult(null);
    setUploadError(null);
    setUploadProgress(0);
    setCopied(false);
  }

  const recipientLocation = parseShareLocation(window.location.pathname, window.location.hash);

  const formattedExpiry = shareResult ? formatExpiryTimestamp(shareResult.expiresAt) : null;

  const isHealthy = health?.status === 'ok' && health.database === 'connected';
  const activeStep = shareResult
    ? 4
    : stage === 'uploading' || stage === 'completing'
      ? 3
      : stage === 'encrypting'
        ? 2
        : 1;

  const steps = [
    { num: 1, label: 'Select' },
    { num: 2, label: 'Encrypt' },
    { num: 3, label: 'Upload' },
    { num: 4, label: 'Sealed' },
  ];

  return (
    <div className="flex min-h-screen flex-col bg-background text-foreground">
      <header className="flex h-14 items-center justify-between border-b border-border px-6 sm:px-10">
        <div className="flex items-center gap-2.5">
          <Lock className="h-4 w-4 text-primary" aria-hidden="true" />
          <span className="text-sm font-semibold tracking-wider uppercase">
            Transio
          </span>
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
                className="font-normal tabular-nums"
              >
                API: {health?.status ?? 'error'}
              </Badge>
              <Badge
                variant={isHealthy ? 'secondary' : 'destructive'}
                className="font-normal tabular-nums"
              >
                Database: {health?.database ?? 'disconnected'}
              </Badge>
            </>
          )}
        </div>
      </header>

      <main className="flex flex-1 items-center justify-center p-4 sm:p-8">
        <div className="w-full max-w-xl border-l-2 border-primary pl-5 sm:pl-6">
          {recipientLocation ? (
            <RecipientShareView
              shareToken={recipientLocation.shareToken}
              decryptionKey={recipientLocation.decryptionKey}
            />
          ) : (
            <section className="rounded-lg border border-border bg-card shadow-lg">
            <div className="grid grid-cols-4 border-b border-border bg-muted/60 text-xs font-medium tracking-wide uppercase">
              {steps.map((step) => {
                const isDone = activeStep > step.num || (step.num === 4 && Boolean(shareResult));
                const isCurrent = activeStep === step.num && !shareResult;
                return (
                  <div
                    key={step.num}
                    className={`flex items-center gap-1.5 border-r border-border px-3 py-2.5 last:border-r-0 ${isDone
                      ? 'text-emerald-400'
                      : isCurrent
                        ? 'text-primary'
                        : 'text-muted-foreground'
                      }`}
                  >
                    <span className="tabular-nums">{step.num}.</span>
                    <span>{step.label}</span>
                  </div>
                );
              })}
            </div>

            <div className="flex flex-col gap-5 p-6 sm:p-7">
              <div>
                <h1 className="text-xl font-semibold tracking-tight text-foreground">
                  {shareResult ? 'Share sealed and ready' : 'Send an encrypted file'}
                </h1>
                <p className="mt-1.5 text-sm leading-relaxed text-muted-foreground">
                  {shareResult
                    ? 'Your file is encrypted and stored. Anyone with this Share Link can decrypt it.'
                    : 'Encrypted locally with AES-GCM before upload. The Decryption Key stays in the URL #fragment.'}
                </p>
              </div>

              {!shareResult && (
                <div
                  onDragOver={handleDragOver}
                  onDragLeave={handleDragLeave}
                  onDrop={(event) => void handleDrop(event)}
                  className={`flex flex-col items-center justify-center rounded-md border border-dashed px-6 py-9 text-center transition-colors duration-150 ${dragging
                    ? 'border-primary bg-primary/5'
                    : 'border-border bg-muted/40 hover:border-zinc-500'
                    }`}
                >
                  <Upload className="mb-3 h-5 w-5 text-muted-foreground" aria-hidden="true" />
                  <p className="text-sm font-medium text-foreground">
                    Drop a file to encrypt &amp; share
                  </p>
                  <p className="mt-1 text-xs text-muted-foreground tabular-nums">
                    Single file · Greater than 0 bytes up to 100 MB
                  </p>
                  <label
                    htmlFor="file-upload"
                    className={`mt-4 inline-flex cursor-pointer items-center rounded-md bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground transition-colors duration-150 hover:bg-primary/90 focus-within:ring-2 focus-within:ring-ring ${uploading ? 'pointer-events-none opacity-50' : ''
                      }`}
                  >
                    Choose file
                  </label>
                  <input
                    id="file-upload"
                    type="file"
                    disabled={uploading}
                    onChange={(event) => void handleFileChange(event)}
                    className="sr-only"
                  />
                </div>
              )}

              {uploading && (
                <div className="flex flex-col gap-2.5 rounded-md border border-border bg-muted/40 p-4">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-medium text-foreground">
                      {stage ? STAGE_LABELS[stage] : 'Processing...'}
                    </span>
                    <span className="font-mono text-primary tabular-nums">
                      {uploadProgress}%
                    </span>
                  </div>
                  <div
                    role="progressbar"
                    aria-label="Upload progress"
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-valuenow={uploadProgress}
                    className="h-1.5 w-full overflow-hidden rounded-full bg-secondary"
                  >
                    <div
                      className="h-full bg-primary transition-[width] duration-150 ease-out"
                      style={{ width: `${uploadProgress}%` }}
                    />
                  </div>
                </div>
              )}

              {uploadError && (
                <div
                  role="alert"
                  className="flex items-start gap-2.5 rounded-md border border-destructive/50 bg-destructive/10 px-3.5 py-3 text-sm text-red-300"
                >
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-destructive" aria-hidden="true" />
                  <span>{uploadError}</span>
                </div>
              )}

              {shareResult && (
                <div className="flex flex-col gap-4">
                  <div className="flex flex-col gap-2">
                    <label
                      htmlFor="share-link"
                      className="text-xs font-medium tracking-wide text-muted-foreground uppercase"
                    >
                      Share Link
                    </label>
                    <div className="flex flex-col gap-2 sm:flex-row">
                      <input
                        id="share-link"
                        type="text"
                        readOnly
                        value={shareResult.shareLink}
                        className="w-full flex-1 rounded-md border border-input bg-muted px-3 py-2 font-mono text-xs text-foreground focus:outline-none focus:ring-2 focus:ring-ring"
                      />
                      <button
                        type="button"
                        onClick={() => void handleCopyLink()}
                        className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-md bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground transition-colors duration-150 hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        {copied ? (
                          <>
                            <Check className="h-4 w-4" aria-hidden="true" />
                            <span>Copied</span>
                          </>
                        ) : (
                          <>
                            <Copy className="h-4 w-4" aria-hidden="true" />
                            <span>Copy Share Link</span>
                          </>
                        )}
                      </button>
                    </div>
                  </div>

                  <div className="flex flex-col items-center gap-2 rounded-md border border-border bg-muted/40 p-4">
                    <ShareQrCode value={shareResult.shareLink} />
                    <p className="text-xs text-muted-foreground">
                      Scan with a phone camera to open this Share Link
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border bg-muted/40 px-3.5 py-2.5 text-xs text-muted-foreground">
                    <div className="flex items-center gap-1.5 tabular-nums">
                      <Clock className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
                      <span>
                        Expires in 24 hours
                        {formattedExpiry ? ` (${formattedExpiry})` : ''}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={handleReset}
                      className="inline-flex items-center gap-1 font-medium text-foreground hover:text-primary"
                    >
                      <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Send another file</span>
                    </button>
                  </div>
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-4 text-xs text-muted-foreground tabular-nums">
                <span>AES-256-GCM</span>
                <span>0 B – 100 MB</span>
                <span>24h Expiry</span>
              </div>
            </div>
          </section>
          )}
        </div>
      </main>
    </div>
  );
}
