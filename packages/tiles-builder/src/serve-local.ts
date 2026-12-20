import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { serializeRoadTileJson } from './compiler';
import { compileGh5Tile, TileOutsideIndiaError } from './on-demand';

export interface LocalTileResult {
  readonly status: number;
  readonly body: string;
}

const inflight = new Map<string, Promise<LocalTileResult>>();

async function compileAndStore(gh5: string, file: string): Promise<LocalTileResult> {
  try {
    const tile = await compileGh5Tile(gh5);
    const body = serializeRoadTileJson(tile);
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, body, 'utf8');
    return { status: 200, body };
  } catch (err) {
    if (err instanceof TileOutsideIndiaError) {
      return { status: 404, body: '' };
    }
    console.error(`tile compile failed for ${gh5}`, err);
    return { status: 502, body: '' };
  }
}

/** Serves a committed tile, or compiles a missing India cell and caches it on disk. */
export async function readOrCompileLocalTile(
  name: string,
  tilesDir: string,
): Promise<LocalTileResult> {
  const file = join(tilesDir, `${name}.json`);
  if (existsSync(file)) {
    return { status: 200, body: await readFile(file, 'utf8') };
  }
  if (name === 'index') {
    return { status: 404, body: '' };
  }
  const pending = inflight.get(name);
  if (pending) return pending;
  const work = compileAndStore(name, file).finally(() => {
    inflight.delete(name);
  });
  inflight.set(name, work);
  return work;
}
