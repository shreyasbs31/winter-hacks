import { Gh5, type Gh5 as Gh5Type } from '@kohra/core/contracts';
import { encodeGh5 as encodeCoreGh5 } from '@kohra/core/match';

const BASE32 = '0123456789bcdefghjkmnpqrstuvwxyz';

/** Same precision-5 encoder as `@kohra/core/match`. */
export function encodeGh5(lat: number, lon: number): Gh5Type {
  return Gh5.parse(encodeCoreGh5(lat, lon));
}

interface GhBounds {
  readonly lat: number;
  readonly lon: number;
  readonly latErr: number;
  readonly lonErr: number;
}

function decodeGh5(hash: Gh5Type): GhBounds {
  let latMin = -90;
  let latMax = 90;
  let lonMin = -180;
  let lonMax = 180;
  let isEven = true;

  for (const char of hash) {
    const cd = BASE32.indexOf(char);
    if (cd < 0) {
      throw new Error(`invalid geohash character ${char}`);
    }
    for (let mask = 16; mask >= 1; mask >>= 1) {
      if (isEven) {
        const mid = (lonMin + lonMax) / 2;
        if ((cd & mask) !== 0) lonMin = mid;
        else lonMax = mid;
      } else {
        const mid = (latMin + latMax) / 2;
        if ((cd & mask) !== 0) latMin = mid;
        else latMax = mid;
      }
      isEven = !isEven;
    }
  }

  return {
    lat: (latMin + latMax) / 2,
    lon: (lonMin + lonMax) / 2,
    latErr: (latMax - latMin) / 2,
    lonErr: (lonMax - lonMin) / 2,
  };
}

function wrapLon(lon: number): number {
  return ((((lon + 180) % 360) + 360) % 360) - 180;
}

/** Own cell plus the eight surrounding geohash-5 neighbours (FR-CTX-01). */
export function neighbors9(gh5: Gh5Type): readonly Gh5Type[] {
  const { lat, lon, latErr, lonErr } = decodeGh5(gh5);
  const cells: Gh5Type[] = [];
  for (const dLat of [1, 0, -1]) {
    for (const dLon of [-1, 0, 1]) {
      const nLat = Math.max(-90, Math.min(90, lat + dLat * latErr * 2));
      const nLon = wrapLon(lon + dLon * lonErr * 2);
      const cell = encodeGh5(nLat, nLon);
      if (!cells.includes(cell)) cells.push(cell);
    }
  }
  return cells;
}
