import { Gh5 } from '@kohra/core/contracts';
import ngeohash from 'ngeohash';

const EARTH_RADIUS_M = 6_371_000;
const DEG_TO_RAD = Math.PI / 180;

export type LatLonCoord = readonly [number, number];

export function encodeGh5(lat: number, lon: number): Gh5 {
  return Gh5.parse(ngeohash.encode(lat, lon, 5));
}

export function areaBboxGeohashes(bbox: {
  readonly minLat: number;
  readonly maxLat: number;
  readonly minLon: number;
  readonly maxLon: number;
}): Gh5[] {
  return ngeohash
    .bboxes(bbox.minLat, bbox.minLon, bbox.maxLat, bbox.maxLon, 5)
    .map((code) => Gh5.parse(code));
}

export function haversineM(aLat: number, aLon: number, bLat: number, bLon: number): number {
  const dLat = (bLat - aLat) * DEG_TO_RAD;
  const dLon = (bLon - aLon) * DEG_TO_RAD;
  const rLat1 = aLat * DEG_TO_RAD;
  const rLat2 = bLat * DEG_TO_RAD;
  const sinDLat = Math.sin(dLat / 2);
  const sinDLon = Math.sin(dLon / 2);
  const h = sinDLat * sinDLat + Math.cos(rLat1) * Math.cos(rLat2) * sinDLon * sinDLon;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h)));
}

export function pointToSegmentDistM(
  pLat: number,
  pLon: number,
  aLat: number,
  aLon: number,
  bLat: number,
  bLon: number,
): number {
  const cosLat = Math.cos(pLat * DEG_TO_RAD);
  const ax = (aLon - pLon) * DEG_TO_RAD * EARTH_RADIUS_M * cosLat;
  const ay = (aLat - pLat) * DEG_TO_RAD * EARTH_RADIUS_M;
  const bx = (bLon - pLon) * DEG_TO_RAD * EARTH_RADIUS_M * cosLat;
  const by = (bLat - pLat) * DEG_TO_RAD * EARTH_RADIUS_M;

  const dx = bx - ax;
  const dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  if (lenSq <= 1e-12) {
    return Math.hypot(ax, ay);
  }
  const t = Math.max(0, Math.min(1, -(ax * dx + ay * dy) / lenSq));
  const cx = ax + t * dx;
  const cy = ay + t * dy;
  return Math.hypot(cx, cy);
}

export function pointToPolylineDistM(
  pLat: number,
  pLon: number,
  coords: readonly LatLonCoord[],
): number {
  if (coords.length === 0) return Number.POSITIVE_INFINITY;
  const first = coords[0];
  if (!first) return Number.POSITIVE_INFINITY;
  if (coords.length === 1) {
    return haversineM(pLat, pLon, first[0], first[1]);
  }
  let best = Number.POSITIVE_INFINITY;
  for (let i = 0; i + 1 < coords.length; i += 1) {
    const a = coords[i];
    const b = coords[i + 1];
    if (!a || !b) continue;
    const d = pointToSegmentDistM(pLat, pLon, a[0], a[1], b[0], b[1]);
    if (d < best) best = d;
  }
  return best;
}

export function segmentIntersectsBbox(
  aLat: number,
  aLon: number,
  bLat: number,
  bLon: number,
  bbox: readonly [number, number, number, number],
): boolean {
  const [minLat, minLon, maxLat, maxLon] = bbox;
  const dx = bLon - aLon;
  const dy = bLat - aLat;

  let t0 = 0;
  let t1 = 1;

  const clips: readonly [number, number][] = [
    [-dx, aLon - minLon],
    [dx, maxLon - aLon],
    [-dy, aLat - minLat],
    [dy, maxLat - aLat],
  ];

  for (const [p, q] of clips) {
    if (Math.abs(p) <= 1e-15) {
      if (q < 0) return false;
      continue;
    }
    const r = q / p;
    if (p < 0) {
      if (r > t1) return false;
      if (r > t0) t0 = r;
    } else {
      if (r < t0) return false;
      if (r < t1) t1 = r;
    }
  }

  return t0 <= t1;
}

export function polylineGeohashes(coords: readonly LatLonCoord[]): Gh5[] {
  const touched = new Set<Gh5>();
  if (coords.length === 0) return [];
  if (coords.length === 1) {
    const pt = coords[0];
    if (pt) touched.add(encodeGh5(pt[0], pt[1]));
    return [...touched].sort();
  }

  for (let i = 0; i + 1 < coords.length; i += 1) {
    const a = coords[i];
    const b = coords[i + 1];
    if (!a || !b) continue;
    const minLat = Math.min(a[0], b[0]);
    const maxLat = Math.max(a[0], b[0]);
    const minLon = Math.min(a[1], b[1]);
    const maxLon = Math.max(a[1], b[1]);
    const candidates = ngeohash.bboxes(minLat, minLon, maxLat, maxLon, 5);
    for (const rawCode of candidates) {
      const box = ngeohash.decode_bbox(rawCode);
      if (segmentIntersectsBbox(a[0], a[1], b[0], b[1], box)) {
        touched.add(Gh5.parse(rawCode));
      }
    }
  }

  return [...touched].sort();
}
