import {
  AlertCircle,
  CheckCircle2,
  Clock,
  Download,
  FileCheck2,
  Flame,
  KeyRound,
  RotateCcw,
  ShieldCheck,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { ShareFlowCard, type FlowStep } from '@/components/ShareFlowCard';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Progress } from '@/components/ui/progress';
import { isValidDecryptionKey } from '@/lib/crypto';
import { formatBytes, formatRemainingTime } from '@/lib/format';
import {
  axiosShareTransport,
  type ShareDetails,
  type ShareTransport,
} from '@/lib/share-transport';
import {
  burnShare,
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
  burned: {
    title: 'This Share was burned',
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

const RECIPIENT_STEPS: FlowStep[] = [
  { num: 1, label: 'Verify share', description: 'Check expiry' },
  { num: 2, label: 'Fetch blob', description: 'Encrypted bytes' },
  { num: 3, label: 'Decrypt locally', description: 'AES-256-GCM' },
  { num: 4, label: 'Save file', description: 'Original name' },
];

const RECIPIENT_FOOTER_ITEMS = ['AES-256-GCM', 'ZERO-KNOWLEDGE', 'TIMED OR BURN'];

function BurnNoticeBanner({ message }: { message: string }) {
  return (
    <Alert className="border-amber-500/40 bg-amber-500/10 text-amber-200">
      <Flame className="h-4 w-4 text-amber-400" aria-hidden="true" />
      <AlertDescription className="text-xs leading-relaxed text-amber-200">
        {message}
      </AlertDescription>
    </Alert>
  );
}

type RecipientState =
  | { status: 'loading' }
  | { status: 'ready'; details: ShareDetails }
  | {
    status: 'downloading';
    details: ShareDetails;
    stage: DownloadShareStage;
    progress: number;
  }
  | { status: 'decrypted'; file: DecryptedShareFile; burned: boolean }
  | { status: 'error'; error: ShareError; details: ShareDetails | null };

function getInitialKeyError(decryptionKey: string): ShareError | null {
  if (!decryptionKey) {
    return new ShareError(
      'missing_key',
      'Missing Decryption Key in the URL #fragment. Decryption cannot proceed without the complete Share Link.',
    );
  }
  if (!isValidDecryptionKey(decryptionKey)) {
    return new ShareError(
      'decryption_failed',
      'Decryption failed. The Decryption Key in the URL #fragment is malformed or corrupted.',
    );
  }
  return null;
}

export function RecipientShareView({
  shareToken,
  decryptionKey,
  transport = axiosShareTransport,
}: RecipientShareViewProps) {
  const keyError = getInitialKeyError(decryptionKey);
  const [state, setState] = useState<RecipientState>({ status: 'loading' });
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    if (keyError) {
      return;
    }

    const controller = new AbortController();

    async function loadShare() {
      try {
        const details = await fetchShareDetails(shareToken, transport, controller.signal);
        if (!controller.signal.aborted) {
          setState({ status: 'ready', details });
        }
      } catch (err) {
        if (!controller.signal.aborted) {
          setState({ status: 'error', error: toShareError(err), details: null });
        }
      }
    }

    void loadShare();

    return () => {
      controller.abort();
    };
  }, [shareToken, keyError, transport]);

  const effectiveState: RecipientState = keyError
    ? { status: 'error', error: keyError, details: null }
    : state;

  const shareDetails =
    effectiveState.status === 'ready' || effectiveState.status === 'downloading'
      ? effectiveState.details
      : effectiveState.status === 'error'
        ? effectiveState.details
        : null;

  useEffect(() => {
    if (!shareDetails || effectiveState.status === 'decrypted') {
      return;
    }

    const expiresAtMs = new Date(shareDetails.expiresAt).getTime();
    const updateTick = () => {
      const current = Date.now();
      setNowMs(current);
      if (!Number.isNaN(expiresAtMs) && current >= expiresAtMs && effectiveState.status === 'ready') {
        setState({
          status: 'error',
          error: new ShareError(
            'expired',
            'This Share has expired and its Encrypted Blob has been removed.',
          ),
          details: null,
        });
      }
    };

    updateTick();
    const intervalId = window.setInterval(updateTick, 1000);
    return () => {
      window.clearInterval(intervalId);
    };
  }, [shareDetails, effectiveState.status]);

  async function handleDownloadAndDecrypt() {
    if (!shareDetails || effectiveState.status === 'downloading') {
      return;
    }

    setState({
      status: 'downloading',
      details: shareDetails,
      stage: 'downloading',
      progress: 0,
    });

    try {
      const file = await downloadAndDecryptShare(shareDetails, decryptionKey, {
        transport,
        onStageChange: (stage) => {
          setState((prev) =>
            prev.status === 'downloading' ? { ...prev, stage } : prev,
          );
        },
        onProgress: (progress) => {
          setState((prev) =>
            prev.status === 'downloading' ? { ...prev, progress } : prev,
          );
        },
      });
      let burned = false;
      if (shareDetails.burnOnDownload) {
        try {
          await burnShare(shareToken, transport);
          burned = true;
        } catch {
          // Do not block the recipient from saving an already-decrypted file.
        }
      }
      setState({ status: 'decrypted', file, burned });
      triggerBrowserDownload(file);
    } catch (err) {
      setState({ status: 'error', error: toShareError(err), details: shareDetails });
    }
  }

  const decryptedFile = effectiveState.status === 'decrypted' ? effectiveState.file : null;
  const isBurnedAfterDownload =
    effectiveState.status === 'decrypted' ? effectiveState.burned : false;
  const shareError = effectiveState.status === 'error' ? effectiveState.error : null;
  const isDownloading = effectiveState.status === 'downloading';

  const activeStep = decryptedFile
    ? 4
    : effectiveState.status === 'downloading'
      ? effectiveState.stage === 'decrypting'
        ? 3
        : 2
      : 1;

  return (
    <ShareFlowCard
      railTitle="Decrypt Flow"
      steps={RECIPIENT_STEPS}
      activeStep={activeStep}
      completed={Boolean(decryptedFile)}
      footerItems={RECIPIENT_FOOTER_ITEMS}
    >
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

      {effectiveState.status === 'loading' && (
        <div className="flex flex-col gap-3 rounded-lg border border-border bg-background p-4">
          <div className="h-4 w-44 animate-pulse rounded bg-secondary" />
          <div className="h-4 w-56 animate-pulse rounded bg-secondary" />
          <div className="h-10 w-full animate-pulse rounded bg-secondary" />
        </div>
      )}

      {shareDetails &&
        !decryptedFile &&
        !(shareError && ERROR_META[shareError.code].hideShareDetails) && (
          <div className="flex flex-col gap-4">
            <dl className="grid grid-cols-1 gap-3 rounded-lg border border-border bg-background p-4 text-sm sm:grid-cols-2">
              <div className="flex flex-col gap-1">
                <dt className="font-mono text-[11px] font-medium tracking-wider text-muted-foreground uppercase">
                  Encrypted Size
                </dt>
                <dd className="font-mono text-sm font-medium text-foreground tabular-nums">
                  {formatBytes(shareDetails.ciphertextSizeBytes)}
                </dd>
              </div>
              <div className="flex flex-col gap-1">
                <dt className="font-mono text-[11px] font-medium tracking-wider text-muted-foreground uppercase">
                  Expiry
                </dt>
                <dd className="flex items-center gap-1.5 font-mono text-sm font-medium text-foreground tabular-nums">
                  <Clock className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
                  <span>{formatRemainingTime(shareDetails.expiresAt, nowMs)}</span>
                </dd>
              </div>
            </dl>

            {/* <div className="flex items-center gap-2 text-xs text-muted-foreground">
              <ShieldCheck className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
              <span>
                Zero-knowledge transfer: the Decryption Key in your URL #fragment never leaves this
                device.
              </span>
            </div> */}

            {shareDetails.burnOnDownload && (
              <BurnNoticeBanner message="Burn on Download is enabled — this Share will be permanently deleted after you download it." />
            )}

            {effectiveState.status === 'downloading' && (
              <div className="flex flex-col gap-2.5 rounded-lg border border-border bg-background p-4">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-medium text-foreground">
                    {STAGE_LABELS[effectiveState.stage]}
                  </span>
                  <span className="font-mono text-primary tabular-nums">
                    {effectiveState.progress}%
                  </span>
                </div>
                <Progress
                  aria-label="Download progress"
                  value={effectiveState.progress}
                  className="h-1.5 bg-secondary"
                />
              </div>
            )}

            {!(shareError && ERROR_META[shareError.code].hideDownloadButton) && (
              <Button
                type="button"
                disabled={isDownloading}
                onClick={() => void handleDownloadAndDecrypt()}
                className="w-full cursor-pointer text-xs font-semibold"
              >
                <Download className="h-4 w-4" aria-hidden="true" />
                <span>{isDownloading ? 'Downloading & Decrypting...' : 'Download & Decrypt'}</span>
              </Button>
            )}
          </div>
        )}

      {decryptedFile && (
        <div className="flex flex-col gap-4">
          <div className="flex items-start justify-between gap-3 rounded-lg border border-border bg-background p-4">
            <div className="flex items-start gap-3">
              <FileCheck2 className="mt-0.5 h-5 w-5 shrink-0 text-primary" aria-hidden="true" />
              <div className="flex flex-col gap-1">
                <span className="text-sm font-semibold text-foreground break-all">
                  {decryptedFile.filename}
                </span>
                <span className="font-mono text-xs text-muted-foreground tabular-nums">
                  {decryptedFile.mimeType} · {formatBytes(decryptedFile.data.byteLength)}
                </span>
              </div>
            </div>
            <CheckCircle2 className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
          </div>

          {isBurnedAfterDownload && (
            <BurnNoticeBanner message="This Share has been burned and its Encrypted Blob has been removed from storage." />
          )}

          <div className="flex flex-wrap items-center justify-between gap-3">
            {!isBurnedAfterDownload && (
              <Button
                type="button"
                onClick={() => triggerBrowserDownload(decryptedFile)}
                className="cursor-pointer text-xs font-semibold"
              >
                <Download className="h-4 w-4" aria-hidden="true" />
                <span>Download again</span>
              </Button>
            )}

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
        <Alert
          variant="destructive"
          className="border-destructive/50 bg-destructive/10 text-red-200"
        >
          {ERROR_META[shareError.code].isKeyError ? (
            <KeyRound className="h-4 w-4 text-destructive" aria-hidden="true" />
          ) : (
            <AlertCircle className="h-4 w-4 text-destructive" aria-hidden="true" />
          )}
          <AlertTitle className="text-red-100">{ERROR_META[shareError.code].title}</AlertTitle>
          <AlertDescription className="gap-3 text-xs leading-relaxed text-red-200/90">
            <span>{shareError.message}</span>
            <div className="flex flex-wrap items-center gap-3 pt-1">
              {ERROR_META[shareError.code].retryable && shareDetails && (
                <Button
                  type="button"
                  size="xs"
                  onClick={() => void handleDownloadAndDecrypt()}
                  className="cursor-pointer font-semibold"
                >
                  <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Retry download</span>
                </Button>
              )}
              <a
                href="/"
                className="inline-flex items-center gap-1.5 text-xs font-medium text-red-100 underline-offset-4 hover:underline"
              >
                <span>Send a new file</span>
              </a>
            </div>
          </AlertDescription>
        </Alert>
      )}
    </ShareFlowCard>
  );
}
