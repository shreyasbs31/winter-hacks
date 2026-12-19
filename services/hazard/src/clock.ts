import { config } from '@kohra/core/contracts';

/** TD 7: cluster rows live until `expires` plus one day; device rows live one day after the write. */
const DAY_S = 24 * 60 * 60;
const MS_PER_S = 1000;

export function clusterTtlEpochS(expiresMs: number): number {
  return Math.floor(expiresMs / MS_PER_S) + DAY_S;
}

export function deviceTtlEpochS(nowMs: number): number {
  return Math.floor(nowMs / MS_PER_S) + DAY_S;
}

/** GSI `byExpiry` partition key, UTC minute of the cluster's `expires` (TD 7, TD 10.7). */
export function expiryKey(expiresMs: number): string {
  const d = new Date(expiresMs);
  const p = (n: number): string => String(n).padStart(2, '0');
  const stamp = `${d.getUTCFullYear()}${p(d.getUTCMonth() + 1)}${p(d.getUTCDate())}${p(d.getUTCHours())}${p(d.getUTCMinutes())}`;
  return `EXP#${stamp}`;
}

/** Minimum gap between retained publishes of one tile (TD 4 S2). */
export function retainedGapMs(): number {
  return MS_PER_S / config.hazard.retainedPerTilePerS;
}

/** How long to wait so this tile stays within `hazard.retainedPerTilePerS`. */
export function publishDelayMs(lastPublishedAt: number | null, now: number): number {
  if (lastPublishedAt === null) return 0;
  const wait = retainedGapMs() - (now - lastPublishedAt);
  return wait > 0 ? wait : 0;
}
