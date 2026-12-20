import { Gh5, type Gh5 as Gh5Type } from '@kohra/core/contracts';
import { encodeGh5 as encodeCoreGh5 } from '@kohra/core/match';

/** Geohash-5 of a point, matching `@kohra/core/match` and the tile builder. */
export function encodeGh5(lat: number, lon: number): Gh5Type {
  return Gh5.parse(encodeCoreGh5(lat, lon));
}

export interface BBox {
  readonly minLon: number;
  readonly minLat: number;
  readonly maxLon: number;
  readonly maxLat: number;
}

/** Geohash-5 cells covering a bbox, sampled on a ~2 km grid. */
export function gh5sCovering(bbox: BBox): readonly Gh5Type[] {
  const cells = new Set<Gh5Type>();
  const latStep = 0.02;
  const lonStep = 0.02;
  const lat0 = Math.min(bbox.minLat, bbox.maxLat);
  const lat1 = Math.max(bbox.minLat, bbox.maxLat);
  const lon0 = Math.min(bbox.minLon, bbox.maxLon);
  const lon1 = Math.max(bbox.minLon, bbox.maxLon);
  for (let lat = lat0; lat <= lat1 + 1e-9; lat += latStep) {
    for (let lon = lon0; lon <= lon1 + 1e-9; lon += lonStep) {
      cells.add(encodeGh5(lat, lon));
    }
  }
  cells.add(encodeGh5(lat1, lon1));
  return [...cells];
}

export function formatBBox(bbox: BBox): string {
  return `${bbox.minLon},${bbox.minLat},${bbox.maxLon},${bbox.maxLat}`;
}

/** Default first-paint box: Pune (`data/areas.json`). Other India cells compile on demand. */
export const DEFAULT_BBOX: BBox = {
  minLon: 73.749847,
  minLat: 18.429497,
  maxLon: 74.020214,
  maxLat: 18.62087,
};

export const DEFAULT_CENTER: { readonly lat: number; readonly lon: number } = {
  lat: 18.52,
  lon: 73.88,
};
