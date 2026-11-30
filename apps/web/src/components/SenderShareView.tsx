import {
  AlertCircle,
  Check,
  Clock,
  Copy,
  Flame,
  RotateCcw,
  Upload,
} from 'lucide-react';
import { lazy, Suspense, useEffect, useRef, useState, type ChangeEvent, type DragEvent } from 'react';
import { ShareFlowCard, type FlowStep } from '@/components/ShareFlowCard';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Progress } from '@/components/ui/progress';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { Separator } from '@/components/ui/separator';
import { Switch } from '@/components/ui/switch';
import { formatExpiryTimestamp } from '@/lib/format';
import type { ExpiryPreset, ShareTransport } from '@/lib/share-transport';

const ShareQrCode = lazy(() =>
  import('@/components/ShareQrCode').then((mod) => ({ default: mod.ShareQrCode })),
);
import {
  createEncryptedShare,
  validateShareFile,
  type CreatedShare,
  type CreateShareStage,
} from '@/lib/shares';

const EXPIRY_OPTIONS: { value: ExpiryPreset; label: string; shortLabel: string }[] = [
  { value: '1h', label: '1 hour', shortLabel: '1h' },
  { value: '5h', label: '5 hours', shortLabel: '5h' },
  { value: '24h', label: '24 hours', shortLabel: '24h' },
  { value: '7d', label: '7 days', shortLabel: '7d' },
];

const SENDER_STEPS: FlowStep[] = [
  { num: 1, label: 'Select File', description: 'Choose a file up to 100 MB' },
  { num: 2, label: 'Encrypt Locally', description: 'Encrypted on your device' },
  { num: 3, label: 'Upload', description: 'Securely upload encrypted data' },
  { num: 4, label: 'Share Link', description: 'Set access limits and share' },
];

const SENDER_FOOTER_ITEMS = ['AES-256-GCM', '0 B – 100 MB', 'TIMED OR BURN'];

const STAGE_LABELS: Record<CreateShareStage, string> = {
  encrypting: 'Encrypting locally with AES-GCM...',
  uploading: 'Uploading Encrypted Blob...',
  completing: 'Activating Share...',
};

type SenderState =
  | { status: 'idle' }
  | { status: 'processing'; stage: CreateShareStage; progress: number }
  | { status: 'error'; message: string }
  | { status: 'ready'; result: CreatedShare };

interface ShareResultPanelProps {
  shareResult: CreatedShare;
  onReset: () => void;
  onCopyError: (message: string) => void;
}

function ShareResultPanel({ shareResult, onReset, onCopyError }: ShareResultPanelProps) {
  const [copied, setCopied] = useState(false);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) {
        clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  async function handleCopyLink() {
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
      onCopyError('Could not copy Share Link to clipboard.');
    }
  }

  const formattedExpiry = formatExpiryTimestamp(shareResult.expiresAt);
  const expiryLabel =
    EXPIRY_OPTIONS.find((option) => option.value === shareResult.expiryPreset)?.label ??
    shareResult.expiryPreset;

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-2">
        <label
          htmlFor="share-link"
          className="font-mono text-[11px] font-medium tracking-wider text-muted-foreground uppercase"
        >
          Share Link
        </label>
        <div className="flex flex-col gap-2 sm:flex-row">
          <Input
            id="share-link"
            type="text"
            readOnly
            value={shareResult.shareLink}
            className="flex-1 bg-background font-mono text-xs"
          />
          <Button
            type="button"
            onClick={() => void handleCopyLink()}
            className="shrink-0 cursor-pointer text-xs font-semibold"
          >
            {copied ? (
              <>
                <Check className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Copied</span>
              </>
            ) : (
              <>
                <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Copy Share Link</span>
              </>
            )}
          </Button>
        </div>
      </div>

      <div className="flex flex-col items-center gap-2 rounded-lg border border-border bg-background p-4">
        <Suspense fallback={<div className="h-42 w-42 animate-pulse rounded bg-secondary" />}>
          <ShareQrCode value={shareResult.shareLink} />
        </Suspense>
        <p className="text-xs text-muted-foreground">
          Scan with a phone camera to open this Share Link
        </p>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-background px-3.5 py-2.5 text-xs text-muted-foreground">
        <div className="flex flex-wrap items-center gap-3 tabular-nums">
          <span className="flex items-center gap-1.5">
            <Clock className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
            <span>
              Expires in {expiryLabel}
              {formattedExpiry ? ` (${formattedExpiry})` : ''}
            </span>
          </span>
          {shareResult.burnOnDownload && (
            <Badge
              variant="outline"
              className="gap-1 border-amber-500/40 bg-amber-500/10 font-mono text-[11px] font-medium text-amber-300"
            >
              <Flame className="h-3 w-3 text-amber-400" aria-hidden="true" />
              <span>Burn on Download</span>
            </Badge>
          )}
        </div>
        <Button
          type="button"
          variant="ghost"
          size="xs"
          onClick={onReset}
          className="cursor-pointer gap-1 text-foreground hover:text-primary"
        >
          <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Send another file</span>
        </Button>
      </div>
    </div>
  );
}

interface SenderShareViewProps {
  transport: ShareTransport;
}

/**
 * Sender-side E2EE file selection, encryption, direct upload, and Share Link view.
 */
export function SenderShareView({ transport }: SenderShareViewProps) {
  const [state, setState] = useState<SenderState>({ status: 'idle' });
  const [dragging, setDragging] = useState(false);
  const [expiryPreset, setExpiryPreset] = useState<ExpiryPreset>('24h');
  const [burnOnDownload, setBurnOnDownload] = useState(false);

  const isProcessing = state.status === 'processing';
  const shareResult = state.status === 'ready' ? state.result : null;

  async function processFile(file: File) {
    const validationError = validateShareFile(file);
    if (validationError) {
      setState({ status: 'error', message: validationError });
      return;
    }

    setState({ status: 'processing', stage: 'encrypting', progress: 0 });

    try {
      const result = await createEncryptedShare(file, {
        transport,
        expiryPreset,
        burnOnDownload,
        onStageChange: (nextStage) => {
          setState((prev) =>
            prev.status === 'processing'
              ? { status: 'processing', stage: nextStage, progress: prev.progress }
              : prev,
          );
        },
        onProgress: (nextProgress) => {
          setState((prev) =>
            prev.status === 'processing'
              ? { status: 'processing', stage: prev.stage, progress: nextProgress }
              : prev,
          );
        },
      });
      setState({ status: 'ready', result });
    } catch (error) {
      setState({
        status: 'error',
        message: error instanceof Error ? error.message : 'Failed to create encrypted share',
      });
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
    if (!isProcessing) {
      setDragging(true);
    }
  }

  function handleDragLeave() {
    setDragging(false);
  }

  async function handleDrop(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    setDragging(false);
    if (isProcessing) {
      return;
    }
    const file = event.dataTransfer.files?.[0];
    if (file) {
      await processFile(file);
    }
  }

  const activeStep =
    state.status === 'ready'
      ? 4
      : state.status === 'processing'
        ? state.stage === 'uploading' || state.stage === 'completing'
          ? 3
          : 2
        : 1;

  return (
    <ShareFlowCard
      railTitle="Transfer Flow"
      steps={SENDER_STEPS}
      activeStep={activeStep}
      completed={state.status === 'ready'}
      footerItems={SENDER_FOOTER_ITEMS}
    >
      <div>
        <h1 className="text-xl font-semibold tracking-tight text-foreground">
          {shareResult ? 'Share sealed and ready' : 'Share files privately'}
        </h1>
        <p className="mt-1.5 text-sm leading-relaxed text-muted-foreground">
          {shareResult
            ? 'Your file is encrypted and stored. Anyone with this Share Link can decrypt it.'
            : 'Your files are encrypted on your device before upload. Only someone with your unique share link can decrypt and access them.'}
        </p>
      </div>

      {!shareResult && (
        <div className="flex flex-col gap-3">
          <div className="flex flex-col rounded-lg border border-border bg-background/80 p-4">
            <div className="flex flex-col gap-2.5">
              <div className="flex items-center justify-between">
                <Label
                  id="expiry-label"
                  className="flex items-center gap-1.5 text-sm font-medium tracking-wider text-muted-foreground"
                >
                  <Clock className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
                  <span>Expires after</span>
                </Label>
                <span className="text-muted-foreground text-sm">
                  {EXPIRY_OPTIONS.find((option) => option.value === expiryPreset)?.label}
                </span>
              </div>

              <RadioGroup
                aria-labelledby="expiry-label"
                value={expiryPreset}
                disabled={isProcessing}
                onValueChange={(value) => setExpiryPreset(value as ExpiryPreset)}
                className="grid grid-cols-4 gap-2"
              >
                {EXPIRY_OPTIONS.map((option) => {
                  const selected = expiryPreset === option.value;
                  const itemId = `expiry-${option.value}`;
                  return (
                    <Label
                      key={option.value}
                      htmlFor={itemId}
                      className={`flex min-h-10 cursor-pointer items-center justify-center rounded-md border px-2 py-2 text-xs transition-colors ${isProcessing ? 'cursor-not-allowed opacity-50' : ''
                        } ${selected
                          ? 'border-primary bg-primary/12 font-semibold text-primary shadow-xs'
                          : 'border-border bg-card text-muted-foreground hover:border-neutral-600 hover:text-foreground'
                        }`}
                    >
                      <RadioGroupItem
                        id={itemId}
                        value={option.value}
                        aria-label={option.label}
                        className="sr-only"
                      />
                      <span>{option.shortLabel}</span>
                    </Label>
                  );
                })}
              </RadioGroup>
            </div>

            {/* <Separator className="my-3.5" /> */}

            <div className="mt-3.5 flex items-center justify-between gap-4 pt-3.5">
              <div className="flex items-center gap-3">
                <div
                  className={`flex size-8 shrink-0 items-center justify-center rounded-md border transition-colors ${burnOnDownload
                    ? 'border-amber-500/40 bg-amber-500/15 text-amber-400'
                    : 'border-border bg-card text-muted-foreground'
                    }`}
                >
                  <Flame className="h-4 w-4" aria-hidden="true" />
                </div>
                <div className="flex flex-col gap-1">
                  <Label
                    htmlFor="burn-on-download"
                    className="cursor-pointer text-sm font-medium text-foreground"
                  >
                    Burn after download
                  </Label>
                  <p className="text-xs text-muted-foreground">
                    Automatically delete the file after its first successful download.
                  </p>
                </div>
              </div>

              <Switch
                id="burn-on-download"
                checked={burnOnDownload}
                disabled={isProcessing}
                onCheckedChange={setBurnOnDownload}
              />
            </div>
          </div>

          <div
            onDragOver={handleDragOver}
            onDragLeave={handleDragLeave}
            onDrop={(event) => void handleDrop(event)}
            className={`flex flex-col items-center justify-center rounded-lg border border-dashed px-6 py-9 text-center transition-colors duration-150 ${dragging
              ? 'border-primary bg-primary/5'
              : 'border-neutral-700 bg-background hover:border-neutral-500'
              }`}
          >
            <Upload className="mb-3 h-5 w-5 text-muted-foreground" aria-hidden="true" />
            <p className="text-sm font-medium text-foreground">
              Drop a file to encrypt &amp; share
            </p>
            <p className="mt-1 text-xs text-muted-foreground tabular-nums">
              Single file up to 100 MB
            </p>
            <Button
              asChild
              size="sm"
              className={`mt-4 text-xs font-semibold ${isProcessing ? 'pointer-events-none opacity-50' : 'cursor-pointer'
                }`}
            >
              <label htmlFor="file-upload">Choose file</label>
            </Button>
            <input
              id="file-upload"
              type="file"
              disabled={isProcessing}
              onChange={(event) => void handleFileChange(event)}
              className="sr-only"
            />
          </div>
        </div>
      )}

      {state.status === 'processing' && (
        <div className="flex flex-col gap-2.5 rounded-lg border border-border bg-background p-4">
          <div className="flex items-center justify-between text-xs">
            <span className="font-medium text-foreground">{STAGE_LABELS[state.stage]}</span>
            <span className="font-mono text-primary tabular-nums">{state.progress}%</span>
          </div>
          <Progress
            aria-label="Upload progress"
            value={state.progress}
            className="h-1.5 bg-secondary"
          />
        </div>
      )}

      {state.status === 'error' && (
        <Alert
          variant="destructive"
          className="border-destructive/50 bg-destructive/10 text-red-300"
        >
          <AlertCircle className="h-4 w-4 text-destructive" aria-hidden="true" />
          <AlertDescription className="text-red-300">{state.message}</AlertDescription>
        </Alert>
      )}

      {shareResult && (
        <ShareResultPanel
          shareResult={shareResult}
          onReset={() => setState({ status: 'idle' })}
          onCopyError={(message) => setState({ status: 'error', message })}
        />
      )}
    </ShareFlowCard>
  );
}
