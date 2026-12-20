import type { LatLon } from '@kohra/core/contracts';

function encodeSignedVarint(val: number): string {
  let sgn = val < 0 ? ~(val << 1) : val << 1;
  let out = '';
  while (sgn >= 0x20) {
    out += String.fromCharCode((0x20 | (sgn & 0x1f)) + 63);
    sgn >>>= 5;
  }
  out += String.fromCharCode(sgn + 63);
  return out;
}

/** Precision-6 polyline encoder for hand-made simulator tiles. */
export function encodePolyline6(points: readonly LatLon[]): string {
  let out = '';
  let prevLat = 0;
  let prevLon = 0;
  for (const pt of points) {
    const latE6 = Math.round(pt.lat * 1e6);
    const lonE6 = Math.round(pt.lon * 1e6);
    out += encodeSignedVarint(latE6 - prevLat);
    out += encodeSignedVarint(lonE6 - prevLon);
    prevLat = latE6;
    prevLon = lonE6;
  }
  return out;
}
