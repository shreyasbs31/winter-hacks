import type { LatLon } from '@kohra/core/contracts';

const EARTH_RADIUS_M = 6_371_008.8;
const DEG_TO_RAD = Math.PI / 180;
const RAD_TO_DEG = 180 / Math.PI;
const MIN_COS_LAT = 1e-6;

export interface SegmentProjection {
  readonly t: number;
  readonly pos: LatLon;
  readonly distM: number;
}

export function distanceM(a: LatLon, b: LatLon): number {
  const dLat = (b.lat - a.lat) * DEG_TO_RAD;
  const dLon = (b.lon - a.lon) * DEG_TO_RAD;
  const lat1 = a.lat * DEG_TO_RAD;
  const lat2 = b.lat * DEG_TO_RAD;
  const sinLat = Math.sin(dLat / 2);
  const sinLon = Math.sin(dLon / 2);
  const h = sinLat * sinLat + Math.cos(lat1) * Math.cos(lat2) * sinLon * sinLon;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h)));
}

export function bearingDeg(a: LatLon, b: LatLon): number {
  const lat1 = a.lat * DEG_TO_RAD;
  const lat2 = b.lat * DEG_TO_RAD;
  const dLon = (b.lon - a.lon) * DEG_TO_RAD;
  const y = Math.sin(dLon) * Math.cos(lat2);
  const x = Math.cos(lat1) * Math.sin(lat2) - Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLon);
  return (Math.atan2(y, x) * RAD_TO_DEG + 360) % 360;
}

export function reverseHeadingDeg(headingDeg: number): number {
  return (headingDeg + 180) % 360;
}

export function angularDiffDeg(aDeg: number, bDeg: number): number {
  const wrapped = ((((aDeg - bDeg) % 360) + 540) % 360) - 180;
  return Math.abs(wrapped);
}

export function projectPointOnSegment(p: LatLon, a: LatLon, b: LatLon): SegmentProjection {
  const midLat = 0.5 * (a.lat + b.lat);
  const midLon = 0.5 * (a.lon + b.lon);
  const cosLat = Math.max(MIN_COS_LAT, Math.cos(midLat * DEG_TO_RAD));

  const ax = (a.lon - midLon) * DEG_TO_RAD * EARTH_RADIUS_M * cosLat;
  const ay = (a.lat - midLat) * DEG_TO_RAD * EARTH_RADIUS_M;
  const bx = (b.lon - midLon) * DEG_TO_RAD * EARTH_RADIUS_M * cosLat;
  const by = (b.lat - midLat) * DEG_TO_RAD * EARTH_RADIUS_M;
  const px = (p.lon - midLon) * DEG_TO_RAD * EARTH_RADIUS_M * cosLat;
  const py = (p.lat - midLat) * DEG_TO_RAD * EARTH_RADIUS_M;

  const vx = bx - ax;
  const vy = by - ay;
  const lenSq = vx * vx + vy * vy;
  if (lenSq <= 1e-12) {
    return { t: 0, pos: a, distM: distanceM(p, a) };
  }

  const rawT = ((px - ax) * vx + (py - ay) * vy) / lenSq;
  const t = Math.max(0, Math.min(1, rawT));
  const pos: LatLon = {
    lat: a.lat + t * (b.lat - a.lat),
    lon: a.lon + t * (b.lon - a.lon),
  };
  return { t, pos, distM: distanceM(p, pos) };
}

/** Same projection as `projectPointOnSegment`, with `t` allowed behind `a` (`t` < 0). */
export function projectPointOnSegmentBehind(p: LatLon, a: LatLon, b: LatLon): SegmentProjection {
  const midLat = 0.5 * (a.lat + b.lat);
  const midLon = 0.5 * (a.lon + b.lon);
  const cosLat = Math.max(MIN_COS_LAT, Math.cos(midLat * DEG_TO_RAD));

  const ax = (a.lon - midLon) * DEG_TO_RAD * EARTH_RADIUS_M * cosLat;
  const ay = (a.lat - midLat) * DEG_TO_RAD * EARTH_RADIUS_M;
  const bx = (b.lon - midLon) * DEG_TO_RAD * EARTH_RADIUS_M * cosLat;
  const by = (b.lat - midLat) * DEG_TO_RAD * EARTH_RADIUS_M;
  const px = (p.lon - midLon) * DEG_TO_RAD * EARTH_RADIUS_M * cosLat;
  const py = (p.lat - midLat) * DEG_TO_RAD * EARTH_RADIUS_M;

  const vx = bx - ax;
  const vy = by - ay;
  const lenSq = vx * vx + vy * vy;
  if (lenSq <= 1e-12) {
    return { t: 0, pos: a, distM: distanceM(p, a) };
  }

  const rawT = ((px - ax) * vx + (py - ay) * vy) / lenSq;
  const t = Math.min(1, rawT);
  const pos: LatLon = {
    lat: a.lat + t * (b.lat - a.lat),
    lon: a.lon + t * (b.lon - a.lon),
  };
  return { t, pos, distM: distanceM(p, pos) };
}

export function metersToLatDeg(meters: number): number {
  return (meters / EARTH_RADIUS_M) * RAD_TO_DEG;
}

export function metersToLonDeg(meters: number, lat: number): number {
  const cosLat = Math.max(MIN_COS_LAT, Math.cos(lat * DEG_TO_RAD));
  return (meters / (EARTH_RADIUS_M * cosLat)) * RAD_TO_DEG;
}

export function interpolateLatLon(a: LatLon, b: LatLon, t: number): LatLon {
  const clamped = Math.max(0, Math.min(1, t));
  return {
    lat: a.lat + clamped * (b.lat - a.lat),
    lon: a.lon + clamped * (b.lon - a.lon),
  };
}
