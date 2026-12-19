import type { LatLon, RoadPoint } from '../contracts';

/** Mean Earth radius (IUGG), metres. */
const EARTH_RADIUS_M = 6_371_008.8;
const RAD = Math.PI / 180;

export function haversineM(a: LatLon, b: LatLon): number {
  const dLat = (b.lat - a.lat) * RAD;
  const dLon = (b.lon - a.lon) * RAD;
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(a.lat * RAD) * Math.cos(b.lat * RAD) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** `s` is comparable only on one way in one direction. */
export function sameRoad(
  a: { readonly way: number; readonly dir: number },
  b: { readonly way: number; readonly dir: number },
): boolean {
  return a.way === b.way && a.dir === b.dir;
}

/** Along the road on one way and direction, otherwise straight-line (TD 10.3). */
export function roadDistanceM(a: RoadPoint, b: RoadPoint): number {
  return sameRoad(a, b) ? Math.abs(a.s - b.s) : haversineM(a, b);
}
