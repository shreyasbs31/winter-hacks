import type { LatLon } from '@kohra/core/contracts';
import { bearingDeg, distanceM } from '@kohra/core/match';

const EARTH_RADIUS_M = 6_371_008.8;
const RAD_TO_DEG = 180 / Math.PI;
const DEG_TO_RAD = Math.PI / 180;
const BASE32 = '0123456789bcdefghjkmnpqrstuvwxyz';

export function offsetLatLon(origin: LatLon, northM: number, eastM: number): LatLon {
  const lat = origin.lat + (northM / EARTH_RADIUS_M) * RAD_TO_DEG;
  const lon =
    origin.lon + (eastM / (EARTH_RADIUS_M * Math.cos(origin.lat * DEG_TO_RAD))) * RAD_TO_DEG;
  return { lat, lon };
}

/** Geohash-5 of a point. Core keeps `encodeGh5` private, so the simulator uses the same algorithm. */
export function encodeGh5(lat: number, lon: number): string {
  let latMin = -90;
  let latMax = 90;
  let lonMin = -180;
  let lonMax = 180;
  let isEven = true;
  let bit = 0;
  let ch = 0;
  let hash = '';

  while (hash.length < 5) {
    if (isEven) {
      const mid = (lonMin + lonMax) / 2;
      if (lon > mid) {
        ch |= 1 << (4 - bit);
        lonMin = mid;
      } else {
        lonMax = mid;
      }
    } else {
      const mid = (latMin + latMax) / 2;
      if (lat > mid) {
        ch |= 1 << (4 - bit);
        latMin = mid;
      } else {
        latMax = mid;
      }
    }
    isEven = !isEven;
    if (bit < 4) {
      bit += 1;
    } else {
      const char = BASE32[ch];
      if (char !== undefined) hash += char;
      bit = 0;
      ch = 0;
    }
  }
  return hash;
}

const NEIGHBOR: Readonly<Record<string, readonly [string, string]>> = {
  n: ['p0r21436x8zb9dcf5h7kjnmqesgutwvy', 'bc01fg45238967deuvhjyznpkmstqrwx'],
  s: ['14365h7k9dcfesgujnmqp0r2twvyx8zb', '238967debc01fg45kmstqrwxuvhjyznp'],
  e: ['bc01fg45238967deuvhjyznpkmstqrwx', 'p0r21436x8zb9dcf5h7kjnmqesgutwvy'],
  w: ['238967debc01fg45kmstqrwxuvhjyznp', '14365h7k9dcfesgujnmqp0r2twvyx8zb'],
};

const BORDER: Readonly<Record<string, readonly [string, string]>> = {
  n: ['prxz', 'bcfguvyz'],
  s: ['028b', '0145hjnp'],
  e: ['bcfguvyz', 'prxz'],
  w: ['0145hjnp', '028b'],
};

function adjacentGh5(hash: string, dir: 'n' | 's' | 'e' | 'w'): string {
  const last = hash.slice(-1);
  let parent = hash.slice(0, -1);
  const type = hash.length % 2;
  const border = BORDER[dir]?.[type] ?? '';
  const neighbor = NEIGHBOR[dir]?.[type] ?? '';
  if (border.includes(last) && parent.length > 0) {
    parent = adjacentGh5(parent, dir);
  }
  const idx = neighbor.indexOf(last);
  const next = idx >= 0 ? BASE32[idx] : last;
  return `${parent}${next ?? last}`;
}

/** Current gh5 plus the 8 neighbours (TD 5). */
export function neighbors9(gh5: string): string[] {
  const n = adjacentGh5(gh5, 'n');
  const s = adjacentGh5(gh5, 's');
  const e = adjacentGh5(gh5, 'e');
  const w = adjacentGh5(gh5, 'w');
  return [
    gh5,
    n,
    s,
    e,
    w,
    adjacentGh5(n, 'e'),
    adjacentGh5(n, 'w'),
    adjacentGh5(s, 'e'),
    adjacentGh5(s, 'w'),
  ];
}

export function gh5CellsAlong(points: readonly LatLon[]): string[] {
  const cells = new Set<string>();
  for (const point of points) {
    cells.add(encodeGh5(point.lat, point.lon));
  }
  return [...cells].sort();
}

export function headingAlong(points: readonly LatLon[]): number {
  const a = points[0];
  const b = points[1] ?? points[0];
  if (!a || !b) return 0;
  return bearingDeg(a, b);
}

export function pathLengthM(points: readonly LatLon[]): number {
  let total = 0;
  for (let i = 1; i < points.length; i += 1) {
    const a = points[i - 1];
    const b = points[i];
    if (a && b) total += distanceM(a, b);
  }
  return total;
}
