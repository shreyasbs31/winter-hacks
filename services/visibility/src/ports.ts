import type { GridCell } from './domain/cell';
import type { HourlyForecast } from './domain/forecast';
import type { CachedCell } from './domain/item';

export interface VisibilityStore {
  get(pk: string): Promise<CachedCell | undefined>;
  put(item: CachedCell): Promise<void>;
  touchRequested(pk: string, at: number): Promise<void>;
  tryLock(cell: GridCell, nowMs: number, untilMs: number): Promise<boolean>;
  unlock(pk: string): Promise<void>;
  listRequestedSince(sinceMs: number): Promise<readonly CachedCell[]>;
}

export interface OpenMeteoClient {
  fetchCells(cells: readonly GridCell[]): Promise<readonly HourlyForecast[]>;
}

export interface Clock {
  now(): number;
  sleep(ms: number): Promise<void>;
}

export interface VisibilityMetrics {
  cacheHit(): void;
  upstreamError(): void;
}
