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
export function formatRemainingTime(isoString: string): string {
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
