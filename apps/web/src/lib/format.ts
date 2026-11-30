/**
 * Formats a byte count into a human-readable B / KB / MB string.
 */
export function formatBytes(bytes: number): string {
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

/**
 * Formats remaining time until an ISO expiry timestamp.
 */
export function formatRemainingTime(isoString: string, nowMs: number = Date.now()): string {
  const expiresAtMs = new Date(isoString).getTime();
  if (Number.isNaN(expiresAtMs)) {
    return 'Unknown';
  }
  const diffMs = Math.max(0, expiresAtMs - nowMs);
  const totalSeconds = Math.floor(diffMs / 1000);
  if (totalSeconds <= 0) {
    return 'Expired';
  }
  const days = Math.floor(totalSeconds / 86_400);
  const hours = Math.floor((totalSeconds % 86_400) / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  if (days > 0) {
    return `${days}d ${hours}h ${minutes}m ${seconds}s remaining`;
  }
  if (hours > 0) {
    return `${hours}h ${minutes}m ${seconds}s remaining`;
  }
  if (minutes > 0) {
    return `${minutes}m ${seconds}s remaining`;
  }
  return `${seconds}s remaining`;
}

/**
 * Formats an ISO timestamp for local display (e.g., "Nov 28, 09:00 PM").
 */
export function formatExpiryTimestamp(isoString: string): string | null {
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
