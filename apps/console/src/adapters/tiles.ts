import { RoadTile, type Gh5, type RoadTile as RoadTileType } from '@kohra/core/contracts';
import { gh5sCovering, type BBox } from './geohash';

export interface TilePort {
  loadBBox(bbox: BBox): Promise<readonly RoadTileType[]>;
  loaded(): readonly RoadTileType[];
}

export function createTileAdapter(): TilePort {
  const cache = new Map<Gh5, RoadTileType>();
  const missing = new Set<Gh5>();

  async function getTile(gh5: Gh5, compile: boolean): Promise<RoadTileType | null> {
    const hit = cache.get(gh5);
    if (hit) return hit;
    if (missing.has(gh5)) return null;
    const url = compile ? `/tiles/v1/${gh5}.json` : `/tiles/v1/${gh5}.json?compile=0`;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        const response = await fetch(url);
        if (response.status === 404) {
          if (attempt < 2) throw new Error('Tile missing');
          if (compile) missing.add(gh5);
          return null;
        }
        if (!response.ok) throw new Error('Tile fetch failed');
        const tile = RoadTile.parse(await response.json());
        if (tile.gh5 !== gh5) return null;
        cache.set(gh5, tile);
        return tile;
      } catch {
        if (attempt === 2) return null;
      }
    }
    return null;
  }

  return {
    async loadBBox(bbox) {
      const ids = [...gh5sCovering(bbox)];
      const compile = ids.length <= 24;
      const workers = [0, 1].map(async () => {
        while (ids.length > 0) {
          const gh5 = ids.shift();
          if (gh5 === undefined) return;
          await getTile(gh5, compile);
        }
      });
      await Promise.all(workers);
      const loadedIds = gh5sCovering(bbox);
      return loadedIds.flatMap((gh5) => {
        const tile = cache.get(gh5);
        return tile ? [tile] : [];
      });
    },
    loaded: () => [...cache.values()],
  };
}
