import { HzPayload, TileState } from '@kohra/core/contracts';

export interface RawGpsFix {
  readonly lat: number;
  readonly lon: number;
  readonly accM: number;
  readonly speedMs: number | null;
  readonly headingDeg: number | null;
  readonly tMs: number;
  readonly sim?: boolean;
}

export interface RawMotionSample {
  readonly axMs2: number;
  readonly ayMs2: number;
  readonly azMs2: number;
  readonly gxDegS: number;
  readonly gyDegS: number;
  readonly gzDegS: number;
  readonly tMs: number;
}

export type TraceSample =
  | { readonly kind: 'gps'; readonly tMs: number; readonly data: RawGpsFix }
  | { readonly kind: 'motion'; readonly tMs: number; readonly data: RawMotionSample }
  | { readonly kind: 'hz'; readonly tMs: number; readonly data: HzPayload }
  | { readonly kind: 'state'; readonly tMs: number; readonly data: TileState };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readNumber(record: Record<string, unknown>, key: string): number | null {
  const value = record[key];
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function readNullableNumber(
  record: Record<string, unknown>,
  key: string,
): number | null | undefined {
  if (!(key in record) || record[key] === null) return null;
  const value = record[key];
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

function parseGpsFix(value: unknown): RawGpsFix | null {
  if (!isRecord(value)) return null;
  const lat = readNumber(value, 'lat');
  const lon = readNumber(value, 'lon');
  const accM = readNumber(value, 'accM');
  const tMs = readNumber(value, 'tMs');
  const speedMs = readNullableNumber(value, 'speedMs');
  const headingDeg = readNullableNumber(value, 'headingDeg');
  if (
    lat === null ||
    lon === null ||
    accM === null ||
    tMs === null ||
    speedMs === undefined ||
    headingDeg === undefined
  ) {
    return null;
  }
  const sim = value['sim'];
  if (sim !== undefined && typeof sim !== 'boolean') return null;
  return sim === undefined
    ? { lat, lon, accM, speedMs, headingDeg, tMs }
    : { lat, lon, accM, speedMs, headingDeg, tMs, sim };
}

function parseMotionSample(value: unknown): RawMotionSample | null {
  if (!isRecord(value)) return null;
  const axMs2 = readNumber(value, 'axMs2');
  const ayMs2 = readNumber(value, 'ayMs2');
  const azMs2 = readNumber(value, 'azMs2');
  const gxDegS = readNumber(value, 'gxDegS');
  const gyDegS = readNumber(value, 'gyDegS');
  const gzDegS = readNumber(value, 'gzDegS');
  const tMs = readNumber(value, 'tMs');
  if (
    axMs2 === null ||
    ayMs2 === null ||
    azMs2 === null ||
    gxDegS === null ||
    gyDegS === null ||
    gzDegS === null ||
    tMs === null
  ) {
    return null;
  }
  return { axMs2, ayMs2, azMs2, gxDegS, gyDegS, gzDegS, tMs };
}

function parseSample(value: unknown, index: number): TraceSample {
  if (!isRecord(value)) {
    throw new Error(`sample ${index} is not an object`);
  }
  const kind = value['kind'];
  const tMs = readNumber(value, 'tMs');
  if (tMs === null) {
    throw new Error(`sample ${index} is missing tMs`);
  }
  if (kind === 'gps') {
    const data = parseGpsFix(value['data']);
    if (data === null) throw new Error(`sample ${index} has invalid GPS data`);
    return { kind: 'gps', tMs, data };
  }
  if (kind === 'motion') {
    const data = parseMotionSample(value['data']);
    if (data === null) throw new Error(`sample ${index} has invalid motion data`);
    return { kind: 'motion', tMs, data };
  }
  if (kind === 'hz') {
    const parsed = HzPayload.safeParse(value['data']);
    if (!parsed.success) throw new Error(`sample ${index} has invalid hz data`);
    return { kind: 'hz', tMs, data: parsed.data };
  }
  if (kind === 'state') {
    const parsed = TileState.safeParse(value['data']);
    if (!parsed.success) throw new Error(`sample ${index} has invalid state data`);
    return { kind: 'state', tMs, data: parsed.data };
  }
  throw new Error(`sample ${index} has unknown kind`);
}

function samplesFromUnknown(value: unknown): unknown[] {
  if (Array.isArray(value)) return value;
  if (!isRecord(value)) {
    throw new Error('trace JSON must be an array or an object');
  }
  if (value['v'] === 1 && Array.isArray(value['samples'])) {
    return value['samples'];
  }
  if (Array.isArray(value['traces'])) {
    return value['traces'];
  }
  throw new Error('trace JSON must be { v:1, samples }, { traces }, or a TraceSample array');
}

/** Accepts `{ v:1, samples }`, `{ traces }`, or a raw TraceSample array. */
export function parseTraceJson(value: unknown): readonly TraceSample[] {
  return samplesFromUnknown(value).map((sample, index) => parseSample(sample, index));
}

export function sortSamples(samples: readonly TraceSample[]): readonly TraceSample[] {
  return samples
    .map((sample, index) => ({ sample, index }))
    .sort((a, b) => a.sample.tMs - b.sample.tMs || a.index - b.index)
    .map(({ sample }) => sample);
}
