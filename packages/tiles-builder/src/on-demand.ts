import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { Gh5, RoadTile, type RoadTile as RoadTileType } from '@kohra/core/contracts';
import ngeohash from 'ngeohash';
import { compileOsmToTiles } from './compiler';
import { fetchOsmMapCovering } from './osm-map';
import {
  fetchOverpassArea,
  ON_DEMAND_OVERPASS_ENDPOINTS,
  ON_DEMAND_OVERPASS_SPAN_DEG,
  type FetchOverpassOptions,
} from './overpass';
import { padBboxForNeighbours } from './geo';
import { StopOverridesFileSchema, type StopOverride } from './schemas';

/** Mainland India plus Andaman, Nicobar and Lakshadweep. */
export const INDIA_BBOX = {
  minLat: 6.4,
  maxLat: 37.2,
  minLon: 68.0,
  maxLon: 97.5,
} as const;

/** Keep one gh5 plus pad inside a single Overpass request (`MAX_OVERPASS_SPAN_DEG` 0.06). */
export const ON_DEMAND_PAD_DEG = 0.006;

export class TileOutsideIndiaError extends Error {
  readonly gh5: string;

  constructor(gh5: string) {
    super(`Tile ${gh5} is outside India`);
    this.name = 'TileOutsideIndiaError';
    this.gh5 = gh5;
  }
}

export function tileIntersectsIndia(gh5Raw: string): boolean {
  const gh5 = Gh5.parse(gh5Raw);
  const [minLat, minLon, maxLat, maxLon] = ngeohash.decode_bbox(gh5);
  return !(
    maxLat < INDIA_BBOX.minLat ||
    minLat > INDIA_BBOX.maxLat ||
    maxLon < INDIA_BBOX.minLon ||
    minLon > INDIA_BBOX.maxLon
  );
}

function emptyTile(gh5: Gh5, builtIso: string, osmIso: string): RoadTileType {
  return RoadTile.parse({
    v: 1,
    gh5,
    built: builtIso,
    osm: osmIso,
    ways: [],
    stops: [],
  });
}

export interface CompileGh5Options extends FetchOverpassOptions {
  readonly overrides?: readonly StopOverride[];
}

function loadStopOverrides(): readonly StopOverride[] {
  const candidates = [join(process.cwd(), 'stop-overrides.json')];
  let dir = process.cwd();
  for (let i = 0; i < 6; i += 1) {
    candidates.push(join(dir, 'data', 'stop-overrides.json'));
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  for (const path of candidates) {
    if (!existsSync(path)) continue;
    try {
      return StopOverridesFileSchema.parse(JSON.parse(readFileSync(path, 'utf8')));
    } catch {
      return [];
    }
  }
  return [];
}

/**
 * Compiles one geohash-5 road tile from Overpass.
 * Cells with no drivable ways still return a valid empty tile so the phone
 * can load coverage instead of treating the cell as unmapped.
 */
export async function compileGh5Tile(
  gh5Raw: string,
  options: CompileGh5Options = {},
): Promise<RoadTileType> {
  const gh5 = Gh5.parse(gh5Raw);
  if (!tileIntersectsIndia(gh5)) {
    throw new TileOutsideIndiaError(gh5);
  }
  const [minLat, minLon, maxLat, maxLon] = ngeohash.decode_bbox(gh5);
  const bbox = padBboxForNeighbours(
    { name: gh5, minLat, maxLat, minLon, maxLon },
    ON_DEMAND_PAD_DEG,
  );
  const { overrides, ...fetchOptions } = options;
  const osm = fetchOptions.postImpl
    ? await fetchOverpassArea(gh5, bbox, {
        timeoutMs: 12_000,
        maxRetries: 1,
        baseDelayMs: 400,
        ...fetchOptions,
      })
    : await fetchOsmMapCovering(bbox, { timeoutMs: 8_000, maxRetryWaitS: 2 }).catch(() =>
        fetchOverpassArea(gh5, bbox, {
          endpoints: ON_DEMAND_OVERPASS_ENDPOINTS,
          timeoutMs: 10_000,
          maxRetries: 0,
          baseDelayMs: 400,
          maxSpanDeg: ON_DEMAND_OVERPASS_SPAN_DEG,
          chunkPauseMs: 0,
          parallelChunks: true,
          ...fetchOptions,
        }),
      );
  const builtIso = new Date().toISOString();
  const compiled = compileOsmToTiles([osm], {
    allowedTiles: new Set([gh5]),
    builtIso,
    overrides: overrides ?? loadStopOverrides(),
  });
  const hit = compiled.tiles.get(gh5);
  if (hit) return hit.tile;
  return emptyTile(gh5, compiled.builtIso, compiled.osmIso);
}
