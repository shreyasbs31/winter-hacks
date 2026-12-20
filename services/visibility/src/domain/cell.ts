import { config } from '@kohra/core/contracts';

export interface GridCell {
  readonly lat: number;
  readonly lon: number;
  readonly id: string;
  readonly pk: string;
}

function roundToCell(value: number): number {
  const deg = config.vis.cellDeg;
  const rounded = Math.round(value / deg) * deg;
  const snapped = Math.round(rounded / deg) * deg;
  return Object.is(snapped, -0) ? 0 : snapped;
}

function oneDecimal(value: number): string {
  return roundToCell(value).toFixed(1);
}

/** Grid cell = lat/lon rounded to `config.vis.cellDeg` (TD 4 S5). */
export function gridCell(lat: number, lon: number): GridCell {
  const cellLat = roundToCell(lat);
  const cellLon = roundToCell(lon);
  const id = `${oneDecimal(cellLat)}_${oneDecimal(cellLon)}`;
  return { lat: cellLat, lon: cellLon, id, pk: `CELL#${id}` };
}
