import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { RoadTile, type LatLon, type RoadTile as RoadTileType } from '@kohra/core/contracts';
import { encodeGh5, neighbors9 } from './geo';
import { buildFixtureRoad, type FixtureRoad } from './fixtures';
import { buildRoadChain, chainOrigin, reverseFromStart } from './road';
import type { RoadKind, Scenario } from './scenario';

const here = dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = join(here, '..', '..', '..');
export const DEFAULT_TILES_DIR = join(REPO_ROOT, 'data', 'tiles', 'v1');

export interface LoadedTiles {
  readonly tiles: readonly RoadTileType[];
  readonly source: 'data' | 'fixture';
  readonly startGh5: string;
}

function addAround(cells: Set<string>, lat: number, lon: number): void {
  for (const cell of neighbors9(encodeGh5(lat, lon))) cells.add(cell);
}

function readTile(dir: string, gh5: string): RoadTileType | null {
  const file = join(dir, `${gh5}.json`);
  if (!existsSync(file)) return null;
  const raw: unknown = JSON.parse(readFileSync(file, 'utf8'));
  return RoadTile.parse(raw);
}

function readCells(dir: string, cells: ReadonlySet<string>): RoadTileType[] {
  const tiles: RoadTileType[] = [];
  for (const gh5 of [...cells].sort()) {
    const tile = readTile(dir, gh5);
    if (tile) tiles.push(tile);
  }
  return tiles;
}

function dataTilesCanRun(scenario: Scenario, tiles: readonly RoadTileType[]): boolean {
  try {
    const origin = chainOrigin(scenario, scenario.headingDeg, tiles);
    buildRoadChain(tiles, origin, scenario.headingDeg);
    return true;
  } catch {
    return false;
  }
}

/** Phone-style load: current gh5 plus 8 neighbours, then the look-ahead cells (TD 5, 13.2). */
function loadNearbyDataTiles(scenario: Scenario, tilesDir: string): RoadTileType[] {
  const cells = new Set<string>();
  addAround(cells, scenario.startLat, scenario.startLon);
  let tiles = readCells(tilesDir, cells);
  for (const point of reverseFromStart(tiles, scenario, scenario.headingDeg)) {
    addAround(cells, point.lat, point.lon);
  }
  tiles = readCells(tilesDir, cells);
  const origin = chainOrigin(scenario, scenario.headingDeg, tiles);
  addAround(cells, origin.lat, origin.lon);
  tiles = readCells(tilesDir, cells);
  if (!dataTilesCanRun(scenario, tiles)) return tiles;

  const forward = buildRoadChain(tiles, origin, scenario.headingDeg);
  for (const point of forward.path.points) addAround(cells, point.lat, point.lon);
  tiles = readCells(tilesDir, cells);
  return tiles;
}

export function loadScenarioTiles(
  scenario: Scenario,
  opts: { readonly tilesDir?: string; readonly allowFixture?: boolean } = {},
): LoadedTiles {
  const start: LatLon = { lat: scenario.startLat, lon: scenario.startLon };
  const startGh5 = encodeGh5(start.lat, start.lon);
  const tilesDir = opts.tilesDir ?? DEFAULT_TILES_DIR;
  const allowFixture = opts.allowFixture ?? true;
  const startTilePresent = existsSync(join(tilesDir, `${startGh5}.json`));

  if (existsSync(tilesDir)) {
    const tiles = loadNearbyDataTiles(scenario, tilesDir);
    if (startTilePresent && dataTilesCanRun(scenario, tiles)) {
      return { tiles, source: 'data', startGh5 };
    }
    if (!allowFixture) {
      throw new Error(
        startTilePresent
          ? `scenario start ${start.lat.toFixed(5)},${start.lon.toFixed(5)} has no runnable road chain in ${tilesDir}`
          : `scenario tile ${startGh5} missing in ${tilesDir}; build tiles for this area or pass fixture tiles`,
      );
    }
    console.error(
      startTilePresent
        ? `scenario start has no road chain in ${tilesDir}; using apps/simulator fixture road`
        : `scenario tile ${startGh5} missing in ${tilesDir}; using apps/simulator fixture road`,
    );
  } else if (!allowFixture) {
    throw new Error(`tiles directory missing: ${tilesDir}`);
  }

  const fixture: FixtureRoad = buildFixtureRoad(scenario.roadKind, start);
  return { tiles: fixture.tiles, source: 'fixture', startGh5 };
}

export function roadKindOf(scenario: Scenario): RoadKind {
  return scenario.roadKind;
}
