import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { RoadTile, type Gh5, type RoadTile as RoadTileType } from '@kohra/core/contracts';
import type { TestAreaBox } from '@kohra/core/match';

export function loadTile(tilesDir: string, gh5: Gh5): RoadTileType | null {
  const path = join(tilesDir, `${gh5}.json`);
  try {
    const raw: unknown = JSON.parse(readFileSync(path, 'utf8'));
    const tile = RoadTile.parse(raw);
    return tile.gh5 === gh5 ? tile : null;
  } catch {
    return null;
  }
}

export function loadTiles(tilesDir: string, cells: readonly Gh5[]): readonly RoadTileType[] {
  const tiles: RoadTileType[] = [];
  const seen = new Set<Gh5>();
  for (const gh5 of cells) {
    if (seen.has(gh5)) continue;
    seen.add(gh5);
    const tile = loadTile(tilesDir, gh5);
    if (tile !== null) tiles.push(tile);
  }
  return tiles;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readBox(value: unknown): TestAreaBox | null {
  if (!isRecord(value)) return null;
  const id = value['id'];
  const name = value['name'];
  const minLat = value['minLat'];
  const maxLat = value['maxLat'];
  const minLon = value['minLon'];
  const maxLon = value['maxLon'];
  if (
    typeof id !== 'string' ||
    typeof name !== 'string' ||
    typeof minLat !== 'number' ||
    typeof maxLat !== 'number' ||
    typeof minLon !== 'number' ||
    typeof maxLon !== 'number'
  ) {
    return null;
  }
  return { id, name, minLat, maxLat, minLon, maxLon };
}

export function loadTestAreas(path: string): readonly TestAreaBox[] {
  try {
    const raw: unknown = JSON.parse(readFileSync(path, 'utf8'));
    if (!Array.isArray(raw)) return [];
    return raw.map(readBox).filter((box): box is TestAreaBox => box !== null);
  } catch {
    return [];
  }
}
