import {
  AlertCircle,
  CheckCircle2,
  Clock,
  Download,
  FileCheck2,
  KeyRound,
  RotateCcw,
  ShieldCheck,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import {
  axiosShareTransport,
  type ShareDetails,
  type ShareTransport,
} from '@/lib/share-transport';
import {
  downloadAndDecryptShare,
  fetchShareDetails,
  ShareError,
  toShareError,
  triggerBrowserDownload,
  type DecryptedShareFile,
  type DownloadShareStage,
  type ShareErrorCode,
} from '@/lib/shares';

interface RecipientShareViewProps {
  shareToken: string;
  decryptionKey: string;
  transport?: ShareTransport;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) {
    return `${bytes} B`;
  }
  const kb = bytes / 1024;
  if (kb < 1024) {
    return `${kb.toFixed(1)} KB`;
  }
  const mb = kb / 1024;
  return `${mb.toFixed(2)} MB`;
}

function formatRemainingTime(isoString: string): string {
  const expiresAtMs = new Date(isoString).getTime();
  if (Number.isNaN(expiresAtMs)) {
    return 'Unknown';
  }
  const diffMs = Math.max(0, expiresAtMs - Date.now());
  const totalMinutes = Math.floor(diffMs / 60_000);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (hours > 0) {
    return `${hours}h ${minutes}m remaining`;
  }
  return `${minutes}m remaining`;
}

const STAGE_LABELS: Record<DownloadShareStage, string> = {
  downloading: 'Downloading Encrypted Blob...',
  decrypting: 'Decrypting locally with AES-GCM...',
};

interface ErrorMeta {
  title: string;
  retryable: boolean;
  hideShareDetails: boolean;
  hideDownloadButton: boolean;
  isKeyError?: boolean;
}

const ERROR_META: Record<ShareErrorCode, ErrorMeta> = {
  not_found: {
    title: 'Share not found',
    retryable: false,
    hideShareDetails: true,
    hideDownloadButton: true,
  },
  expired: {
    title: 'This Share has expired',
    retryable: false,
    hideShareDetails: true,
    hideDownloadButton: true,
  },
  missing_key: {
    title: 'Missing Decryption Key',
    retryable: false,
    hideShareDetails: true,
    hideDownloadButton: true,
    isKeyError: true,
  },
  download_interrupted: {
    title: 'Download interrupted',
    retryable: true,
    hideShareDetails: false,
    hideDownloadButton: true,
  },
  decryption_failed: {
    title: 'Decryption failed',
    retryable: false,
    hideShareDetails: false,
    hideDownloadButton: true,
  },
  unknown: {
    title: 'Unable to load Share',
    retryable: false,
    hideShareDetails: true,
    hideDownloadButton: true,
  },
};

export function RecipientShareView({
  shareToken,
  decryptionKey,
  transport = axiosShareTransport,
}: RecipientShareViewProps) {
  const [loading, setLoading] = useState(true);
  const [shareDetails, setShareDetails] = useState<ShareDetails | null>(null);
  const [shareError, setShareError] = useState<ShareError | null>(null);
  const [downloading, setDownloading] = useState(false);
  const [stage, setStage] = useState<DownloadShareStage | null>(null);
  const [progress, setProgress] = useState(0);
  const [decryptedFile, setDecryptedFile] = useState<DecryptedShareFile | null>(null);

  useEffect(() => {
    let cancelled = false;

    async function loadShare() {
      setLoading(true);
      setShareError(null);
      try {
        const details = await fetchShareDetails(shareToken, transport);
        if (!cancelled) {
          setShareDetails(details);
          if (!decryptionKey) {
            setShareError(
              new ShareError(
                'missing_key',
                'Missing Decryption Key in the URL #fragment. Decryption cannot proceed without the complete Share Link.',
              ),
            );
          }
        }
      } catch (err) {
        if (!cancelled) {
          setShareError(toShareError(err));
        }
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    }

    void loadShare();

    return () => {
      cancelled = true;
    };
  }, [shareToken, decryptionKey, transport]);

  async function handleDownloadAndDecrypt() {
    if (!shareDetails || downloading) {
      return;
    }

    setDownloading(true);
    setStage('downloading');
    setProgress(0);
    setShareError(null);

    try {
      const file = await downloadAndDecryptShare(shareDetails, decryptionKey, {
        onStageChange: setStage,
        onProgress: setProgress,
        transport,
      });
      setDecryptedFile(file);
      triggerBrowserDownload(file);
    } catch (err) {
      setShareError(toShareError(err));
    } finally {
      setDownloading(false);
      setStage(null);
    }
  }

  const activeStep = decryptedFile
    ? 4
    : stage === 'decrypting'
      ? 3
      : stage === 'downloading'
        ? 2
        : 1;

  const steps = [
    { num: 1, label: 'Verify' },
    { num: 2, label: 'Fetch' },
    { num: 3, label: 'Decrypt' },
    { num: 4, label: 'Saved' },
  ];

  return (
    <section className="rounded-lg border border-border bg-card shadow-lg">
      <div className="grid grid-cols-4 border-b border-border bg-muted/60 text-xs font-medium tracking-wide uppercase">
        {steps.map((step) => {
          const isDone = activeStep > step.num || (step.num === 4 && Boolean(decryptedFile));
          const isCurrent = activeStep === step.num && !decryptedFile;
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
            {decryptedFile ? 'File decrypted and saved' : 'Encrypted file ready'}
          </h1>
          <p className="mt-1.5 text-sm leading-relaxed text-muted-foreground">
            {decryptedFile
              ? 'Decryption completed in your browser. Your original file has been saved.'
              : 'This Share is encrypted end-to-end. Inspect the details below before downloading and decrypting locally.'}
          </p>
        </div>

        {loading && (
          <div className="flex flex-col gap-3 rounded-md border border-border bg-muted/40 p-4">
            <div className="h-4 w-44 animate-pulse rounded bg-secondary" />
            <div className="h-4 w-56 animate-pulse rounded bg-secondary" />
            <div className="h-10 w-full animate-pulse rounded bg-secondary" />
          </div>
        )}

        {!loading && shareDetails && !decryptedFile && !(shareError && ERROR_META[shareError.code].hideShareDetails) && (
          <div className="flex flex-col gap-4">
            <dl className="grid grid-cols-1 gap-3 rounded-md border border-border bg-muted/40 p-4 text-sm sm:grid-cols-2">
              <div className="flex flex-col gap-1">
                <dt className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
                  Encrypted Size
                </dt>
                <dd className="font-mono text-sm font-medium text-foreground tabular-nums">
                  {formatBytes(shareDetails.ciphertextSizeBytes)}
                </dd>
              </div>
              <div className="flex flex-col gap-1">
                <dt className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
                  Expiry
                </dt>
                <dd className="flex items-center gap-1.5 text-sm font-medium text-foreground tabular-nums">
                  <Clock className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
                  <span>{formatRemainingTime(shareDetails.expiresAt)}</span>
                </dd>
              </div>
            </dl>

            <div className="flex items-center gap-2 text-xs text-muted-foreground">
              <ShieldCheck className="h-4 w-4 shrink-0 text-emerald-400" aria-hidden="true" />
              <span>
                Zero-knowledge transfer: the Decryption Key in your URL #fragment never leaves this device.
              </span>
            </div>

            {downloading && (
              <div className="flex flex-col gap-2.5 rounded-md border border-border bg-muted/40 p-4">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-medium text-foreground">
                    {stage ? STAGE_LABELS[stage] : 'Processing...'}
                  </span>
                  <span className="font-mono text-primary tabular-nums">{progress}%</span>
                </div>
                <div
                  role="progressbar"
                  aria-label="Download progress"
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={progress}
                  className="h-1.5 w-full overflow-hidden rounded-full bg-secondary"
                >
                  <div
                    className="h-full bg-primary transition-[width] duration-150 ease-out"
                    style={{ width: `${progress}%` }}
                  />
                </div>
              </div>
            )}

            {!(shareError && ERROR_META[shareError.code].hideDownloadButton) && (
              <button
                type="button"
                disabled={downloading}
                onClick={() => void handleDownloadAndDecrypt()}
                className="inline-flex w-full items-center justify-center gap-2 rounded-md bg-primary px-4 py-2.5 text-sm font-semibold text-primary-foreground transition-colors duration-150 hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50"
              >
                <Download className="h-4 w-4" aria-hidden="true" />
                <span>{downloading ? 'Downloading & Decrypting...' : 'Download & Decrypt'}</span>
              </button>
            )}
          </div>
        )}

        {decryptedFile && (
          <div className="flex flex-col gap-4">
            <div className="flex items-start justify-between gap-3 rounded-md border border-emerald-500/30 bg-emerald-500/10 p-4">
              <div className="flex items-start gap-3">
                <FileCheck2 className="mt-0.5 h-5 w-5 shrink-0 text-emerald-400" aria-hidden="true" />
                <div className="flex flex-col gap-1">
                  <span className="text-sm font-semibold text-foreground break-all">
                    {decryptedFile.filename}
                  </span>
                  <span className="text-xs text-muted-foreground tabular-nums">
                    {decryptedFile.mimeType} · {formatBytes(decryptedFile.data.byteLength)}
                  </span>
                </div>
              </div>
              <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" aria-hidden="true" />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3">
              <button
                type="button"
                onClick={() => triggerBrowserDownload(decryptedFile)}
                className="inline-flex items-center gap-1.5 rounded-md bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground transition-colors duration-150 hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <Download className="h-4 w-4" aria-hidden="true" />
                <span>Download again</span>
              </button>

              <a
                href="/"
                className="inline-flex items-center gap-1.5 text-xs font-medium text-muted-foreground hover:text-foreground"
              >
                <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Send another file</span>
              </a>
            </div>
          </div>
        )}

        {shareError && (
          <div
            role="alert"
            className="flex flex-col gap-3 rounded-md border border-destructive/50 bg-destructive/10 px-4 py-3.5 text-sm text-red-200"
          >
            <div className="flex items-start gap-2.5">
              {ERROR_META[shareError.code].isKeyError ? (
                <KeyRound className="mt-0.5 h-4 w-4 shrink-0 text-destructive" aria-hidden="true" />
              ) : (
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-destructive" aria-hidden="true" />
              )}
              <div className="flex flex-col gap-1">
                <span className="font-semibold text-red-100">
                  {ERROR_META[shareError.code].title}
                </span>
                <span className="text-xs leading-relaxed text-red-200/90">
                  {shareError.message}
                </span>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-3 pl-6">
              {ERROR_META[shareError.code].retryable && shareDetails && (
                <button
                  type="button"
                  onClick={() => void handleDownloadAndDecrypt()}
                  className="inline-flex items-center gap-1.5 rounded-md bg-primary px-3 py-1.5 text-xs font-semibold text-primary-foreground transition-colors duration-150 hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Retry download</span>
                </button>
              )}
              <a
                href="/"
                className="inline-flex items-center gap-1.5 text-xs font-medium text-red-100 underline-offset-4 hover:underline"
              >
                <span>Send a new file</span>
              </a>
            </div>
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-4 text-xs text-muted-foreground tabular-nums">
          <span>AES-256-GCM</span>
          <span>Zero-Knowledge</span>
          <span>24h Expiry</span>
        </div>
      </div>
    </section>
  );
}
