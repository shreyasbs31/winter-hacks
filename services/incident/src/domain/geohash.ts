import { Gh5 } from '@kohra/core/contracts';
import type { BBox } from './types';

const BASE32 = '0123456789bcdefghjkmnpqrstuvwxyz';
const GEOHASH5_LON_STEP = 360 / 8192;
const GEOHASH5_LAT_STEP = 180 / 4096;

export function encodeGeohash5(lat: number, lon: number): Gh5 {
  let minLat = -90;
  let maxLat = 90;
  let minLon = -180;
  let maxLon = 180;
  let even = true;
  let bit = 0;
  let ch = 0;
  let hash = '';

  while (hash.length < 5) {
    if (even) {
      const mid = (minLon + maxLon) / 2;
      if (lon >= mid) {
        ch = (ch << 1) | 1;
        minLon = mid;
      } else {
        ch = ch << 1;
        maxLon = mid;
      }
    } else {
      const mid = (minLat + maxLat) / 2;
      if (lat >= mid) {
        ch = (ch << 1) | 1;
        minLat = mid;
      } else {
        ch = ch << 1;
        maxLat = mid;
      }
    }
    even = !even;
    bit += 1;
    if (bit === 5) {
      const letter = BASE32[ch];
      if (letter === undefined) {
        throw new Error(`Invalid geohash bit index: ${ch}`);
      }
      hash += letter;
      bit = 0;
      ch = 0;
    }
  }
  return Gh5.parse(hash);
}

export function tilesForBBox(bbox: BBox, maxTiles = 64): Gh5[] | null {
  const latCells = Math.floor((bbox.maxLat - bbox.minLat) / GEOHASH5_LAT_STEP) + 2;
  const lonCells = Math.floor((bbox.maxLon - bbox.minLon) / GEOHASH5_LON_STEP) + 2;
  if (latCells * lonCells > maxTiles) return null;

  const tiles = new Set<Gh5>();
  const startLat = Math.floor((bbox.minLat + 90) / GEOHASH5_LAT_STEP) * GEOHASH5_LAT_STEP - 90;
  const startLon = Math.floor((bbox.minLon + 180) / GEOHASH5_LON_STEP) * GEOHASH5_LON_STEP - 180;

  for (let lat = startLat; lat <= bbox.maxLat + GEOHASH5_LAT_STEP * 0.5; lat += GEOHASH5_LAT_STEP) {
    const sampleLat = Math.min(Math.max(lat + GEOHASH5_LAT_STEP * 0.5, -89.9999), 89.9999);
    if (sampleLat + GEOHASH5_LAT_STEP * 0.5 < bbox.minLat) continue;
    if (sampleLat - GEOHASH5_LAT_STEP * 0.5 > bbox.maxLat) break;

    for (
      let lon = startLon;
      lon <= bbox.maxLon + GEOHASH5_LON_STEP * 0.5;
      lon += GEOHASH5_LON_STEP
    ) {
      const sampleLon = Math.min(Math.max(lon + GEOHASH5_LON_STEP * 0.5, -179.9999), 179.9999);
      if (sampleLon + GEOHASH5_LON_STEP * 0.5 < bbox.minLon) continue;
      if (sampleLon - GEOHASH5_LON_STEP * 0.5 > bbox.maxLon) break;
      tiles.add(encodeGeohash5(sampleLat, sampleLon));
      if (tiles.size > maxTiles) return null;
    }
  }
  return [...tiles];
}
