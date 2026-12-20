import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { RoadTile, type Gh5 } from '@kohra/core/contracts';
import { compileOsmToTiles, type CompiledTileArtifact } from './compiler';
import { areaCoverageGeohashes, padBboxForNeighbours } from './geo';
import { formatPrettierJson } from './json-format';
import { fetchOverpassArea, type HttpPostFn } from './overpass';
import {
  AreasFileSchema,
  OverpassResponseSchema,
  StopOverridesFileSchema,
  TileIndexSchema,
  type AreaBbox,
  type OverpassResponse,
  type TileIndex,
  type TileIndexArea,
  type TileIndexEntry,
} from './schemas';

export interface BuildRunOptions {
  readonly dataDir?: string;
  readonly areas?: readonly string[];
  readonly fetch?: boolean;
  readonly endpoint?: string;
  readonly builtIso?: string;
  readonly ifChangedOnly?: boolean;
  readonly maxGzipBytes?: number;
  readonly postImpl?: HttpPostFn;
  readonly sleepImpl?: (ms: number) => Promise<void>;
}

export interface BuildRunSummary {
  readonly dataDir: string;
  readonly selectedAreas: readonly string[];
  readonly tiles: readonly TileIndexEntry[];
  readonly index: TileIndex;
  readonly written: boolean;
}

export function resolveDefaultDataDir(): string {
  const fromCwd = resolve(process.cwd(), 'data');
  if (existsSync(join(fromCwd, 'areas.json'))) {
    return fromCwd;
  }
  const here = dirname(fileURLToPath(import.meta.url));
  return resolve(here, '..', '..', '..', 'data');
}

function readJsonFile(filePath: string): unknown {
  const raw = readFileSync(filePath, 'utf8');
  return JSON.parse(raw);
}

/** Prefer a plain extract; fall back to `.json.gz` when the uncompressed file exceeds GitHub's 100 MB limit. */
export function readCachedOverpass(rawDir: string, areaId: string): OverpassResponse {
  const jsonPath = join(rawDir, `${areaId}.json`);
  const gzipPath = join(rawDir, `${areaId}.json.gz`);
  if (existsSync(jsonPath)) {
    return OverpassResponseSchema.parse(readJsonFile(jsonPath));
  }
  if (existsSync(gzipPath)) {
    const text = gunzipSync(readFileSync(gzipPath)).toString('utf8');
    return OverpassResponseSchema.parse(JSON.parse(text));
  }
  throw new Error(
    `Missing cached Overpass file ${jsonPath} or ${gzipPath}. Run with --fetch to download OSM data.`,
  );
}

function sameTileContent(a: RoadTile, b: RoadTile): boolean {
  if (a.v !== b.v || a.gh5 !== b.gh5 || a.osm !== b.osm) return false;
  return (
    JSON.stringify(a.ways) === JSON.stringify(b.ways) &&
    JSON.stringify(a.stops) === JSON.stringify(b.stops)
  );
}

function isUpToDate(
  tilesDir: string,
  indexPath: string,
  compiledTiles: ReadonlyMap<Gh5, CompiledTileArtifact>,
  selectedAreas: readonly string[],
): boolean {
  if (!existsSync(indexPath)) return false;
  try {
    const existingIndex = TileIndexSchema.parse(readJsonFile(indexPath));
    for (const areaId of selectedAreas) {
      if (!(areaId in existingIndex.areas)) return false;
    }
    for (const [gh5, artifact] of compiledTiles.entries()) {
      const tilePath = join(tilesDir, `${gh5}.json`);
      if (!existsSync(tilePath)) return false;
      const existingTile = RoadTile.parse(readJsonFile(tilePath));
      if (!sameTileContent(existingTile, artifact.tile)) return false;
    }
    return true;
  } catch {
    return false;
  }
}

/** Runs the end-to-end OSM fetch/load, tile compilation, schema validation, and manifest write. */
export async function runBuild(options: BuildRunOptions = {}): Promise<BuildRunSummary> {
  const dataDir = resolve(options.dataDir ?? resolveDefaultDataDir());
  const areasPath = join(dataDir, 'areas.json');
  const overridesPath = join(dataDir, 'stop-overrides.json');
  const rawDir = join(dataDir, 'raw');
  const tilesDir = join(dataDir, 'tiles', 'v1');
  const indexPath = join(tilesDir, 'index.json');

  const allAreas = AreasFileSchema.parse(readJsonFile(areasPath));
  const overrides = existsSync(overridesPath)
    ? StopOverridesFileSchema.parse(readJsonFile(overridesPath))
    : [];

  const allAreaIds = Object.keys(allAreas);
  const selectedAreas = options.areas && options.areas.length > 0 ? [...options.areas] : allAreaIds;

  if (selectedAreas.length === 0) {
    throw new Error(`No areas defined in ${areasPath}`);
  }

  const areaConfigs: { readonly id: string; readonly bbox: AreaBbox }[] = [];
  for (const areaId of selectedAreas) {
    const bbox = allAreas[areaId];
    if (!bbox) {
      throw new Error(`Unknown area "${areaId}". Available areas: ${allAreaIds.join(', ')}`);
    }
    areaConfigs.push({ id: areaId, bbox });
  }

  mkdirSync(rawDir, { recursive: true });
  mkdirSync(tilesDir, { recursive: true });

  const allowedTiles = new Set<Gh5>();
  const areaAllowedTiles = new Map<string, Set<Gh5>>();
  const areaInputs = new Map<string, OverpassResponse>();

  for (const { id, bbox } of areaConfigs) {
    const gh5List = areaCoverageGeohashes(bbox);
    const areaSet = new Set<Gh5>(gh5List);
    areaAllowedTiles.set(id, areaSet);
    for (const gh5 of gh5List) {
      allowedTiles.add(gh5);
    }

    const rawPath = join(rawDir, `${id}.json`);
    if (options.fetch) {
      const fetched = await fetchOverpassArea(id, padBboxForNeighbours(bbox), {
        endpoint: options.endpoint,
        postImpl: options.postImpl,
        sleepImpl: options.sleepImpl,
        cacheDir: join(rawDir, 'chunks'),
      });
      writeFileSync(rawPath, `${JSON.stringify(fetched)}\n`, 'utf8');
      areaInputs.set(id, fetched);
    } else {
      areaInputs.set(id, readCachedOverpass(rawDir, id));
    }
  }

  const compiled = compileOsmToTiles([...areaInputs.values()], {
    overrides,
    allowedTiles,
    builtIso: options.builtIso,
    maxGzipBytes: options.maxGzipBytes,
  });

  if (
    options.ifChangedOnly &&
    !options.fetch &&
    !options.builtIso &&
    isUpToDate(tilesDir, indexPath, compiled.tiles, selectedAreas)
  ) {
    const existingIndex = TileIndexSchema.parse(readJsonFile(indexPath));
    return {
      dataDir,
      selectedAreas,
      tiles: existingIndex.tiles,
      index: existingIndex,
      written: false,
    };
  }

  const builtTileEntries = new Map<Gh5, TileIndexEntry>();
  for (const [gh5, artifact] of compiled.tiles.entries()) {
    const tilePath = join(tilesDir, `${gh5}.json`);
    writeFileSync(tilePath, artifact.json, 'utf8');
    builtTileEntries.set(gh5, {
      gh5,
      ways: artifact.tile.ways.length,
      stops: artifact.tile.stops.length,
      bytes: artifact.bytes,
      gzipBytes: artifact.gzipBytes,
      built: compiled.builtIso,
      osm: compiled.osmIso,
    });
  }

  const builtAreasRecord: Record<string, TileIndexArea> = {};
  for (const { id, bbox } of areaConfigs) {
    const areaSet = areaAllowedTiles.get(id) ?? new Set<Gh5>();
    const rawTs = areaInputs.get(id)?.osm3s?.timestamp_osm_base;
    const osmParsed = rawTs ? Date.parse(rawTs) : Number.NaN;
    const areaOsm = Number.isFinite(osmParsed)
      ? new Date(osmParsed).toISOString()
      : compiled.osmIso;
    const areaTiles = [...compiled.tiles.keys()].filter((gh5) => areaSet.has(gh5)).sort();
    builtAreasRecord[id] = {
      bbox,
      osm: areaOsm,
      tiles: areaTiles,
    };
  }

  let mergedAreas = builtAreasRecord;
  if (selectedAreas.length < allAreaIds.length && existsSync(indexPath)) {
    try {
      const prevIndex = TileIndexSchema.parse(readJsonFile(indexPath));
      const nextAreas: Record<string, TileIndexArea> = {};
      for (const [k, v] of Object.entries(prevIndex.areas)) {
        if (!(k in builtAreasRecord)) {
          nextAreas[k] = v;
        }
      }
      for (const [k, v] of Object.entries(builtAreasRecord)) {
        nextAreas[k] = v;
      }
      mergedAreas = nextAreas;

      for (const entry of prevIndex.tiles) {
        if (!builtTileEntries.has(entry.gh5) && existsSync(join(tilesDir, `${entry.gh5}.json`))) {
          builtTileEntries.set(entry.gh5, entry);
        }
      }
    } catch {
      mergedAreas = builtAreasRecord;
    }
  }

  const tileEntries = [...builtTileEntries.values()].sort((a, b) => a.gh5.localeCompare(b.gh5));
  const index = TileIndexSchema.parse({
    v: 1,
    built: compiled.builtIso,
    osm: compiled.osmIso,
    attribution: compiled.attribution,
    licence: 'ODbL',
    areas: mergedAreas,
    tiles: tileEntries,
  });

  writeFileSync(indexPath, formatPrettierJson(index), 'utf8');

  const keepTileFiles = new Set(tileEntries.map((entry) => `${entry.gh5}.json`));
  keepTileFiles.add('index.json');
  for (const name of readdirSync(tilesDir)) {
    if (name.endsWith('.json') && !keepTileFiles.has(name)) {
      unlinkSync(join(tilesDir, name));
    }
  }

  return {
    dataDir,
    selectedAreas,
    tiles: tileEntries,
    index,
    written: true,
  };
}
