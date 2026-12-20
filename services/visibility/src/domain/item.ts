import {
  EpochMs,
  VisibilityLevel,
  config,
  type VisibilityResponse as VisibilityBody,
} from '@kohra/core/contracts';
import { z } from 'zod';
import { bodyFromSlice, sliceFromForecast } from './forecast';

const CachedNow = z.strictObject({
  vis: z.number().nonnegative(),
  level: VisibilityLevel,
  at: EpochMs,
});

const CachedOutlook = z.strictObject({
  t: EpochMs,
  vis: z.number().nonnegative(),
  level: VisibilityLevel,
});

export const CachedCell = z.object({
  PK: z.string().min(1),
  cell: z.string().min(1),
  now: CachedNow,
  outlook: z.array(CachedOutlook),
  fetchedAt: EpochMs,
  lastRequested: EpochMs,
  ttl: z.number().int().positive(),
  lockUntil: EpochMs.optional(),
});
export type CachedCell = z.infer<typeof CachedCell>;

export function cacheTtlEpochS(fetchedAtMs: number): number {
  return Math.floor(fetchedAtMs / 1000) + config.vis.cacheDdbMin * 60;
}

export function isFresh(item: CachedCell, nowMs: number): boolean {
  return nowMs - item.fetchedAt < config.vis.cacheDdbMin * 60 * 1000;
}

export function hasForecast(item: CachedCell): boolean {
  return item.fetchedAt > 0;
}

export function bodyFromCache(item: CachedCell, source: string, nowMs: number): VisibilityBody {
  const points = [
    { t: item.now.at, vis: item.now.vis },
    ...item.outlook.map((point) => ({ t: point.t, vis: point.vis })),
  ];
  return bodyFromSlice(item.cell, sliceFromForecast({ points }, nowMs), source);
}

export function parseCachedCell(raw: unknown): CachedCell | undefined {
  const parsed = CachedCell.safeParse(raw);
  return parsed.success ? parsed.data : undefined;
}
