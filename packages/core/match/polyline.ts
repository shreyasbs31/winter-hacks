import type { LatLon } from '@kohra/core/contracts';

const POLYLINE_PRECISION_SCALE = 1e6;

export function decodePolyline6(encoded: string): readonly LatLon[] {
  if (encoded.length === 0) return [];
  const points: LatLon[] = [];
  let index = 0;
  let latE6 = 0;
  let lonE6 = 0;

  while (index < encoded.length) {
    const dLat = decodeSignedVarint(encoded, index);
    if (dLat === null) break;
    index = dLat.nextIndex;

    const dLon = decodeSignedVarint(encoded, index);
    if (dLon === null) break;
    index = dLon.nextIndex;

    latE6 += dLat.value;
    lonE6 += dLon.value;
    points.push({
      lat: latE6 / POLYLINE_PRECISION_SCALE,
      lon: lonE6 / POLYLINE_PRECISION_SCALE,
    });
  }

  return points;
}

function decodeSignedVarint(
  encoded: string,
  startIndex: number,
): { readonly value: number; readonly nextIndex: number } | null {
  let index = startIndex;
  let result = 0;
  let shift = 0;
  let byte: number;

  do {
    if (index >= encoded.length) return null;
    byte = encoded.charCodeAt(index) - 63;
    index += 1;
    if (shift < 32) {
      result |= (byte & 0x1f) << shift;
    }
    shift += 5;
  } while (byte >= 0x20 && shift < 35);

  const magnitude = result >>> 1;
  const value = (result & 1) !== 0 ? -magnitude - 1 : magnitude;
  return { value, nextIndex: index };
}
