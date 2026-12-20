import { config } from '@kohra/core/contracts';
import type { GridCell } from '../src/domain/cell';
import type { HourlyForecast } from '../src/domain/forecast';
import { cacheTtlEpochS, hasForecast, type CachedCell } from '../src/domain/item';
import { visibilityLevel } from '../src/domain/bands';
import type { Clock, OpenMeteoClient, VisibilityMetrics, VisibilityStore } from '../src/ports';
import type { VisibilityRuntime } from '../src/run';

export class MemoryStore implements VisibilityStore {
  readonly items = new Map<string, CachedCell>();

  get(pk: string): Promise<CachedCell | undefined> {
    const item = this.items.get(pk);
    return Promise.resolve(
      item === undefined ? undefined : { ...item, outlook: [...item.outlook] },
    );
  }

  put(item: CachedCell): Promise<void> {
    this.items.set(item.PK, { ...item, outlook: [...item.outlook] });
    return Promise.resolve();
  }

  touchRequested(pk: string, at: number): Promise<void> {
    const item = this.items.get(pk);
    if (item !== undefined) this.items.set(pk, { ...item, lastRequested: at });
    return Promise.resolve();
  }

  tryLock(cell: GridCell, nowMs: number, untilMs: number): Promise<boolean> {
    const existing = this.items.get(cell.pk);
    if (existing?.lockUntil !== undefined && existing.lockUntil >= nowMs) {
      return Promise.resolve(false);
    }
    const vis = config.vis.defaultM;
    const base: CachedCell = existing ?? {
      PK: cell.pk,
      cell: cell.id,
      now: { vis, level: visibilityLevel(vis), at: nowMs },
      outlook: [],
      fetchedAt: 0,
      lastRequested: nowMs,
      ttl: cacheTtlEpochS(nowMs),
    };
    this.items.set(cell.pk, { ...base, lastRequested: nowMs, lockUntil: untilMs });
    return Promise.resolve(true);
  }

  unlock(pk: string): Promise<void> {
    const item = this.items.get(pk);
    if (item === undefined) return Promise.resolve();
    const next = { ...item };
    delete next.lockUntil;
    this.items.set(pk, next);
    return Promise.resolve();
  }

  listRequestedSince(sinceMs: number): Promise<readonly CachedCell[]> {
    return Promise.resolve(
      [...this.items.values()].filter((item) => item.lastRequested >= sinceMs && hasForecast(item)),
    );
  }
}

export class FakeWeather implements OpenMeteoClient {
  calls = 0;
  batchSizes: number[] = [];
  fail = false;
  delayMs = 0;
  visByCell = new Map<string, number>();
  defaultVis = 800;
  hourly: number[] | undefined;
  stepMs = 3_600_000;

  async fetchCells(cells: readonly GridCell[]): Promise<readonly HourlyForecast[]> {
    this.calls += 1;
    this.batchSizes.push(cells.length);
    if (this.delayMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, this.delayMs));
    }
    if (this.fail) throw new Error('open-meteo down');
    return cells.map((cell) => forecastFor(this, cell));
  }
}

function forecastFor(weather: FakeWeather, cell: GridCell): HourlyForecast {
  const vis = weather.visByCell.get(cell.id) ?? weather.defaultVis;
  const start = Date.UTC(2026, 11, 20, 0, 0, 0);
  const hours = weather.hourly ?? Array.from({ length: config.vis.outlookHours }, () => vis);
  return {
    points: hours.map((value, index) => ({ t: start + index * weather.stepMs, vis: value })),
  };
}

export class FakeClock implements Clock {
  current: number;

  constructor(current: number) {
    this.current = current;
  }

  now(): number {
    return this.current;
  }

  sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }
}

export class FakeMetrics implements VisibilityMetrics {
  hits = 0;
  errors = 0;

  cacheHit(): void {
    this.hits += 1;
  }

  upstreamError(): void {
    this.errors += 1;
  }
}

export function runtimeOf(args: {
  readonly store?: MemoryStore;
  readonly weather?: FakeWeather;
  readonly clock?: FakeClock;
  readonly metrics?: FakeMetrics;
}): VisibilityRuntime & {
  store: MemoryStore;
  weather: FakeWeather;
  clock: FakeClock;
  metrics: FakeMetrics;
} {
  return {
    store: args.store ?? new MemoryStore(),
    weather: args.weather ?? new FakeWeather(),
    clock: args.clock ?? new FakeClock(Date.UTC(2026, 11, 20, 0, 30, 0)),
    metrics: args.metrics ?? new FakeMetrics(),
  };
}

export function httpEvent(args: {
  readonly path: string;
  readonly query?: Record<string, string>;
  readonly method?: string;
}): unknown {
  return {
    rawPath: args.path,
    queryStringParameters: args.query ?? null,
    requestContext: {
      requestId: 'req-1',
      stage: '$default',
      http: { method: args.method ?? 'GET', path: args.path },
    },
  };
}
