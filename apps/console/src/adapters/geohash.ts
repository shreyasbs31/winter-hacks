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

/** Default first-paint box: Manipal field-test area (`data/areas.json`). Other India cells compile on demand. */
export const DEFAULT_BBOX: BBox = {
  minLon: 74.74,
  minLat: 13.32,
  maxLon: 74.794,
  maxLat: 13.358,
};

export const DEFAULT_CENTER: { readonly lat: number; readonly lon: number } = {
  lat: 13.3525,
  lon: 74.7928,
};

/** A city box can cover more than the 24-tile load limit. Focus the centre at a size the map can load. */
export function focusWindow(bbox: BBox): BBox {
  const lat = (bbox.minLat + bbox.maxLat) / 2;
  const lon = (bbox.minLon + bbox.maxLon) / 2;
  const halfLat = Math.min(0.03, Math.max(0.01, (bbox.maxLat - bbox.minLat) / 2));
  const halfLon = Math.min(0.03, Math.max(0.01, (bbox.maxLon - bbox.minLon) / 2));
  return {
    minLat: lat - halfLat,
    maxLat: lat + halfLat,
    minLon: lon - halfLon,
    maxLon: lon + halfLon,
  };
}

export const CONSOLE_AREAS: readonly {
  readonly id: string;
  readonly name: string;
  readonly bbox: BBox;
}[] = [
  { id: 'manipal', name: 'Manipal', bbox: DEFAULT_BBOX },
  {
    id: 'nuh',
    name: 'Nuh',
    bbox: { minLat: 28.0, maxLat: 28.16, minLon: 76.94, maxLon: 77.16 },
  },
  {
    id: 'yamuna',
    name: 'Yamuna',
    bbox: { minLat: 27.35, maxLat: 27.75, minLon: 77.55, maxLon: 77.9 },
  },
  {
    id: 'noida',
    name: 'Noida',
    bbox: { minLat: 28.400667, maxLat: 28.63547, minLon: 77.292886, maxLon: 77.506517 },
  },
  {
    id: 'greater-noida',
    name: 'Greater Noida',
    bbox: { minLat: 28.38, maxLat: 28.63, minLon: 77.42, maxLon: 77.58 },
  },
  {
    id: 'delhi',
    name: 'Delhi',
    bbox: { minLat: 28.4046285, maxLat: 28.8834464, minLon: 76.8388351, maxLon: 77.3453379 },
  },
  {
    id: 'pune',
    name: 'Pune',
    bbox: { minLat: 18.429497, maxLat: 18.62087, minLon: 73.749847, maxLon: 74.020214 },
  },
];
