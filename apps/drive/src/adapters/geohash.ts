import { Gh5 } from '@kohra/core/contracts';
import ngeohash from 'ngeohash';

export function encodeGeohash5(lat: number, lon: number): Gh5 {
  return Gh5.parse(ngeohash.encode(lat, lon, 5));
}

export function neighbors9(gh5: Gh5): readonly Gh5[] {
  const validCenter = Gh5.parse(gh5);
  const around = ngeohash.neighbors(validCenter).map((cell) => Gh5.parse(cell));
  return [validCenter, ...around];
}
