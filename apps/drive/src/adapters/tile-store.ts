import { RoadTile, config, type Gh5, type RoadTile as RoadTileType } from '@kohra/core/contracts';
import { clear, createStore, delMany, entries, get, set } from 'idb-keyval';
import { z } from 'zod';
import type { TileStorePort } from '../engine';

const Cached = z.object({ tile: RoadTile, fetchedAt: z.number(), accessedAt: z.number() });
type Cached = z.infer<typeof Cached>;
const maxAgeMs = config.tiles.freshDays * 86_400_000;

export function createTileStoreAdapter(): TileStorePort {
  const disk = createStore('kohra-tiles', 'v1');
  const lru = new Map<Gh5, Cached>();
  let writes: Promise<void> = Promise.resolve();

  function record(entry: Cached, persist: boolean): RoadTileType {
    const { gh5 } = entry.tile;
    lru.delete(gh5);
    lru.set(gh5, entry);
    if (lru.size > config.tiles.cacheMax) {
      const oldest = lru.keys().next().value;
      if (oldest) lru.delete(oldest);
    }
    if (persist) {
      writes = writes
        .then(async () => {
          await set(gh5, entry, disk);
          const tiles = await entries<string, Cached>(disk);
          const excess = tiles.length - config.tiles.cacheMax;
          if (excess > 0) {
            tiles.sort((a, b) => a[1].accessedAt - b[1].accessedAt);
            await delMany(
              tiles.slice(0, excess).map(([key]) => key),
              disk,
            );
          }
        })
        .catch(() => undefined);
    }
    return entry.tile;
  }

  return {
    async getTile(gh5) {
      let cached = lru.get(gh5);
      if (!cached) {
        const stored = Cached.safeParse(await get<unknown>(gh5, disk).catch(() => undefined));
        if (stored.success && stored.data.tile.gh5 === gh5) cached = stored.data;
      }
      const accessedAt = Date.now();
      if (cached && accessedAt - cached.fetchedAt <= maxAgeMs) {
        return record({ ...cached, accessedAt }, true);
      }
      try {
        const res = await fetch('/tiles/v1/' + gh5 + '.json');
        if (res.status === 404) return null;
        if (!res.ok) throw new Error('Tile fetch failed');
        const tile = RoadTile.parse(await res.json());
        if (tile.gh5 !== gh5) return null;
        return record({ tile, accessedAt, fetchedAt: accessedAt }, true);
      } catch {
        return cached ? record(cached, false) : null;
      }
    },
    getLoadedTiles: () => [...lru.values()].map(({ tile }) => tile),
    listAvailableWays() {
      const ways = new Map<number, { gh5: Gh5; wayId: number; name: string | null }>();
      for (const { tile } of lru.values()) {
        for (const way of tile.ways) {
          if (!ways.has(way.id)) ways.set(way.id, { gh5: tile.gh5, wayId: way.id, name: way.n });
        }
      }
      return [...ways.values()];
    },
    getTileForWay(wayId) {
      return (
        [...lru.values()].find(({ tile }) => tile.ways.some(({ id }) => id === wayId))?.tile ?? null
      );
    },
    async clearCache() {
      lru.clear();
      await writes;
      await clear(disk);
    },
  };
}
