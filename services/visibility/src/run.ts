import { config, type VisibilityResponse } from '@kohra/core/contracts';
import { gridCell, type GridCell } from './domain/cell';
import { buildVisibilityBody, fallbackBody } from './domain/forecast';
import {
  bodyFromCache,
  cacheTtlEpochS,
  hasForecast,
  isFresh,
  type CachedCell,
} from './domain/item';
import type { Clock, OpenMeteoClient, VisibilityMetrics, VisibilityStore } from './ports';

/** Short lock so a crashed fetch does not pin the cell. Not a product threshold. */
const LOCK_MS = 10_000;
const POLL_MS = 50;
const POLL_TRIES = LOCK_MS / POLL_MS;

export interface VisibilityRuntime {
  readonly store: VisibilityStore;
  readonly weather: OpenMeteoClient;
  readonly clock: Clock;
  readonly metrics: VisibilityMetrics;
}

const inflight = new Map<string, Promise<VisibilityResponse>>();

function cacheItem(
  cell: GridCell,
  body: VisibilityResponse,
  fetchedAt: number,
  lastRequested: number,
): CachedCell {
  return {
    PK: cell.pk,
    cell: cell.id,
    now: body.now,
    outlook: body.outlook,
    fetchedAt,
    lastRequested,
    ttl: cacheTtlEpochS(fetchedAt),
  };
}

async function fetchAndStore(
  runtime: VisibilityRuntime,
  cell: GridCell,
  nowMs: number,
): Promise<VisibilityResponse> {
  const forecasts = await runtime.weather.fetchCells([cell]);
  const forecast = forecasts[0];
  if (forecast === undefined) throw new Error('open-meteo empty batch');
  const body = buildVisibilityBody({
    cell: cell.id,
    forecast,
    nowMs,
    source: 'open-meteo',
  });
  await runtime.store.put(cacheItem(cell, body, nowMs, nowMs));
  return body;
}

async function waitForPeer(
  runtime: VisibilityRuntime,
  cell: GridCell,
): Promise<CachedCell | undefined> {
  for (let i = 0; i < POLL_TRIES; i += 1) {
    await runtime.clock.sleep(POLL_MS);
    const item = await runtime.store.get(cell.pk);
    if (item !== undefined && hasForecast(item) && isFresh(item, runtime.clock.now())) return item;
  }
  return runtime.store.get(cell.pk);
}

async function loadCell(runtime: VisibilityRuntime, cell: GridCell): Promise<VisibilityResponse> {
  const nowMs = runtime.clock.now();
  const existing = await runtime.store.get(cell.pk);
  if (existing !== undefined && hasForecast(existing)) {
    await runtime.store.touchRequested(cell.pk, nowMs);
    if (isFresh(existing, nowMs)) {
      runtime.metrics.cacheHit();
      return bodyFromCache(existing, 'cache', nowMs);
    }
  }

  const locked = await runtime.store.tryLock(cell, nowMs, nowMs + LOCK_MS);
  if (!locked) {
    const peer = await waitForPeer(runtime, cell);
    if (peer !== undefined && hasForecast(peer) && isFresh(peer, runtime.clock.now())) {
      runtime.metrics.cacheHit();
      return bodyFromCache(peer, 'cache', runtime.clock.now());
    }
    if (peer !== undefined && hasForecast(peer)) {
      return bodyFromCache(peer, 'stale', runtime.clock.now());
    }
    return fallbackBody(cell.id, runtime.clock.now(), 'fallback');
  }

  try {
    return await fetchAndStore(runtime, cell, runtime.clock.now());
  } catch {
    runtime.metrics.upstreamError();
    const latest = (await runtime.store.get(cell.pk)) ?? existing;
    if (latest !== undefined && hasForecast(latest)) {
      return bodyFromCache(latest, 'stale', runtime.clock.now());
    }
    return fallbackBody(cell.id, runtime.clock.now(), 'fallback');
  } finally {
    await runtime.store.unlock(cell.pk);
  }
}

/** Cache miss fetches Open-Meteo once per cell; concurrent callers share the in-flight promise. */
export function getVisibility(
  runtime: VisibilityRuntime,
  lat: number,
  lon: number,
): Promise<VisibilityResponse> {
  const cell = gridCell(lat, lon);
  const pending = inflight.get(cell.pk);
  if (pending !== undefined) return pending;
  const work = loadCell(runtime, cell).finally(() => {
    inflight.delete(cell.pk);
  });
  inflight.set(cell.pk, work);
  return work;
}

export function resetInflight(): void {
  inflight.clear();
}

export async function refreshRequested(runtime: VisibilityRuntime): Promise<number> {
  const nowMs = runtime.clock.now();
  const since = nowMs - config.vis.refreshRequestedWithinMin * 60 * 1000;
  const cells = (await runtime.store.listRequestedSince(since)).filter(hasForecast);
  let refreshed = 0;
  for (let i = 0; i < cells.length; i += config.vis.refreshBatchCells) {
    const batch = cells.slice(i, i + config.vis.refreshBatchCells);
    const grid = batch.map((item) => gridCellFromId(item));
    try {
      const forecasts = await runtime.weather.fetchCells(grid);
      for (let j = 0; j < batch.length; j += 1) {
        const item = batch[j];
        const forecast = forecasts[j];
        const cell = grid[j];
        if (item === undefined || forecast === undefined || cell === undefined) continue;
        const body = buildVisibilityBody({
          cell: cell.id,
          forecast,
          nowMs,
          source: 'open-meteo',
        });
        await runtime.store.put(cacheItem(cell, body, nowMs, item.lastRequested));
        refreshed += 1;
      }
    } catch {
      runtime.metrics.upstreamError();
    }
  }
  return refreshed;
}

function gridCellFromId(item: CachedCell): GridCell {
  const [latRaw, lonRaw] = item.cell.split('_');
  const lat = Number(latRaw);
  const lon = Number(lonRaw);
  return gridCell(lat, lon);
}
