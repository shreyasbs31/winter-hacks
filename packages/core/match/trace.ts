import {
  ROAD_CLASSES,
  config,
  type LatLon,
  type RoadClass,
  type RoadDir,
  type RoadTile,
} from '@kohra/core/contracts';
import { angularDiffDeg, bearingDeg, distanceM } from './geo';
import { decodePolyline6 } from './polyline';

/** One tile way prepared for tracing: points in drawing order and metres to each point. */
export interface TraceWay {
  readonly id: number;
  readonly cls: RoadClass;
  readonly name: string | null;
  readonly o: -1 | 0 | 1;
  readonly nx: readonly number[];
  readonly pv: readonly number[];
  readonly points: readonly LatLon[];
  readonly cum: readonly number[];
}

export type TraceWays = ReadonlyMap<number, TraceWay>;

/** A point on a way in the direction of travel (`s` metres from the way's entry). */
export interface RoadAnchor {
  readonly way: number;
  readonly dir: RoadDir;
  readonly s: number;
}

const MAX_HOPS = 64;

export function traceWaysOf(tiles: readonly RoadTile[]): TraceWays {
  const ways = new Map<number, TraceWay>();
  for (const tile of tiles) {
    for (const w of tile.ways) {
      if (ways.has(w.id)) continue;
      const points = decodePolyline6(w.g);
      if (points.length < 2) continue;
      const cum: number[] = [0];
      for (let i = 1; i < points.length; i += 1) {
        cum.push(at(cum, i - 1) + distanceM(pt(points, i - 1), pt(points, i)));
      }
      ways.set(w.id, {
        id: w.id,
        cls: ROAD_CLASSES[w.c] ?? 'unclassified',
        name: w.n,
        o: w.o,
        nx: w.nx,
        pv: w.pv,
        points,
        cum,
      });
    }
  }
  return ways;
}

/**
 * Walks `lengthM` against the direction of travel from `from` (TD 12.8): down its own way, then
 * into the joining way with the smallest turn, as the look-ahead path does (FR-CTX-03). Stops at
 * an unloaded way or where every joining way turns more than `path.maxTurnDeg` (FR-MAP-04).
 */
export function traceBack(ways: TraceWays, from: RoadAnchor, lengthM: number): LatLon[] {
  let way = ways.get(from.way);
  if (!way || lengthM <= 0) return [];
  let dir = from.dir;
  let len = lengthOf(way);
  let f = clamp(dir === 1 ? from.s : len - from.s, 0, len);
  let left = lengthM;
  const out: LatLon[] = [pointAt(way, f)];

  for (let hop = 0; hop < MAX_HOPS; hop += 1) {
    const stopF = dir === 1 ? Math.max(0, f - left) : Math.min(len, f + left);
    const points = way.points;
    const between = way.cum
      .map((c, i) => ({ c, p: pt(points, i) }))
      .filter(({ c }) => c > Math.min(f, stopF) && c < Math.max(f, stopF));
    if (dir === 1) between.reverse();
    for (const { p } of between) out.push(p);
    out.push(pointAt(way, stopF));
    left -= Math.abs(f - stopF);
    const atEntry = dir === 1 ? stopF <= 0 : stopF >= len;
    if (left <= 0 || !atEntry) return out;

    const next = predecessor(ways, way, dir);
    if (!next) return out;
    way = next.way;
    dir = next.dir;
    len = lengthOf(way);
    f = dir === 1 ? len : 0;
  }
  return out;
}

function predecessor(
  ways: TraceWays,
  way: TraceWay,
  dir: RoadDir,
): { readonly way: TraceWay; readonly dir: RoadDir } | null {
  const entry = dir === 1 ? first(way) : last(way);
  const leaving =
    dir === 1 ? bearingDeg(first(way), pt(way.points, 1)) : bearingDeg(last(way), nextToLast(way));
  let best: { way: TraceWay; dir: RoadDir; turn: number } | null = null;
  for (const id of dir === 1 ? way.pv : way.nx) {
    const w = ways.get(id);
    if (!w || w.id === way.id) continue;
    const options: { dir: RoadDir; arriving: number }[] = [];
    if (same(last(w), entry) && w.o !== -1) {
      options.push({ dir: 1, arriving: bearingDeg(nextToLast(w), last(w)) });
    }
    if (same(first(w), entry) && w.o !== 1) {
      options.push({ dir: -1, arriving: bearingDeg(pt(w.points, 1), first(w)) });
    }
    for (const o of options) {
      const turn = angularDiffDeg(o.arriving, leaving);
      if (turn <= config.path.maxTurnDeg && (!best || turn < best.turn)) {
        best = { way: w, dir: o.dir, turn };
      }
    }
  }
  return best ? { way: best.way, dir: best.dir } : null;
}

function pointAt(way: TraceWay, f: number): LatLon {
  for (let i = 1; i < way.points.length; i += 1) {
    const c0 = at(way.cum, i - 1);
    const c1 = at(way.cum, i);
    if (f <= c1) {
      const t = c1 > c0 ? (f - c0) / (c1 - c0) : 0;
      const a = pt(way.points, i - 1);
      const b = pt(way.points, i);
      return { lat: a.lat + (b.lat - a.lat) * t, lon: a.lon + (b.lon - a.lon) * t };
    }
  }
  return last(way);
}

function lengthOf(way: TraceWay): number {
  return at(way.cum, way.cum.length - 1);
}

function first(way: TraceWay): LatLon {
  return pt(way.points, 0);
}

function last(way: TraceWay): LatLon {
  return pt(way.points, way.points.length - 1);
}

function nextToLast(way: TraceWay): LatLon {
  return pt(way.points, way.points.length - 2);
}

function same(a: LatLon, b: LatLon): boolean {
  return a.lat === b.lat && a.lon === b.lon;
}

function pt(points: readonly LatLon[], i: number): LatLon {
  return points[i] ?? { lat: 0, lon: 0 };
}

function at(values: readonly number[], i: number): number {
  return values[i] ?? 0;
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}
