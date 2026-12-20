import { config, type LatLon, type RoadDir, type RoadTile } from '@kohra/core/contracts';
import {
  buildLookAheadPath,
  createGreedyMatcher,
  createRoadIndex,
  traceBack,
  traceWaysOf,
  type LookAheadPath,
  type RoadIndex,
  type RoadMatch,
} from '@kohra/core/match';
import { headingAlong } from './geo';
import type { Scenario } from './scenario';

/** Runway behind the YAML start so spawned vehicles sit on the same road (TD 13.2). */
export const CHAIN_BACK_M = 1600;

export interface RoadChain {
  readonly tiles: readonly RoadTile[];
  readonly index: RoadIndex;
  readonly match: RoadMatch;
  readonly path: LookAheadPath;
  readonly dir: RoadDir;
  readonly headingDeg: number;
}

export interface Pose {
  readonly lat: number;
  readonly lon: number;
  readonly headingDeg: number;
  readonly sM: number;
}

function interpolatePath(path: LookAheadPath, alongM: number): Pose {
  const points = path.points;
  if (points.length === 0) {
    throw new Error('look-ahead path is empty');
  }
  const first = points[0];
  if (!first) throw new Error('look-ahead path is empty');
  if (alongM <= 0 || points.length === 1) {
    const next = points[1] ?? first;
    return {
      lat: first.lat,
      lon: first.lon,
      headingDeg: headingAlong([first, next]),
      sM: Math.max(0, alongM),
    };
  }
  for (let i = 1; i < points.length; i += 1) {
    const a = points[i - 1];
    const b = points[i];
    if (!a || !b) continue;
    if (alongM <= b.alongM + 1e-9) {
      const span = b.alongM - a.alongM;
      const t = span > 1e-9 ? (alongM - a.alongM) / span : 0;
      return {
        lat: a.lat + (b.lat - a.lat) * t,
        lon: a.lon + (b.lon - a.lon) * t,
        headingDeg: headingAlong([a, b]),
        sM: alongM,
      };
    }
  }
  const last = points[points.length - 1] ?? first;
  const prev = points[points.length - 2] ?? last;
  return {
    lat: last.lat,
    lon: last.lon,
    headingDeg: headingAlong([prev, last]),
    sM: path.totalLengthM,
  };
}

function matchAt(tiles: readonly RoadTile[], start: LatLon, headingDeg: number): RoadMatch | null {
  const matcher = createGreedyMatcher({ tiles, testAreasEnabled: false });
  const snap = matcher.matchFix({
    lat: start.lat,
    lon: start.lon,
    accM: config.sim.gpsNoiseM,
    speedMs: config.sim.carDesiredMs,
    headingDeg,
    tMs: 0,
  });
  return snap.match;
}

/** Points walking backward from the YAML start along the matched road (TD 12.8, 13.2). */
export function reverseFromStart(
  tiles: readonly RoadTile[],
  scenario: Scenario,
  headingDeg: number,
  backM: number = CHAIN_BACK_M,
): LatLon[] {
  const match = matchAt(tiles, { lat: scenario.startLat, lon: scenario.startLon }, headingDeg);
  if (!match) return [];
  return traceBack(traceWaysOf(tiles), { way: match.way, dir: match.dir, s: match.sM }, backM);
}

/**
 * Chain origin sits behind the YAML start along the same road, not a straight-line offset
 * that can snap onto a different street (TD 13.2).
 */
export function chainOrigin(
  scenario: Scenario,
  headingDeg: number,
  tiles: readonly RoadTile[],
): { lat: number; lon: number } {
  const back = reverseFromStart(tiles, scenario, headingDeg);
  const origin = back[back.length - 1];
  if (origin) return origin;
  return { lat: scenario.startLat, lon: scenario.startLon };
}

/**
 * Road chain from tiles: snap the start, then core look-ahead (TD 13.2).
 * Direction comes from the match heading, not a forced drawing-order sign.
 */
export function buildRoadChain(
  tiles: readonly RoadTile[],
  start: LatLon,
  headingDeg: number,
  dir?: RoadDir,
): RoadChain {
  const snapMatch = matchAt(tiles, start, headingDeg);
  if (!snapMatch) {
    throw new Error(
      `no road match at ${start.lat.toFixed(5)},${start.lon.toFixed(5)}; load tiles covering the start`,
    );
  }
  const index = createRoadIndex(tiles);
  const match: RoadMatch = dir === undefined ? snapMatch : { ...snapMatch, dir };
  const path = buildLookAheadPath(index, match);
  if (path.totalLengthM < 100) {
    throw new Error(
      `look-ahead from start is only ${path.totalLengthM.toFixed(0)} m; need a longer road chain`,
    );
  }
  return {
    tiles,
    index,
    match,
    path,
    dir: match.dir,
    headingDeg: match.segmentHeadingDeg,
  };
}

/** Along-path metres of the YAML start, used as the lead vehicle spawn point. */
export function startAlongM(chain: RoadChain, scenario: Scenario): number {
  const proj = chain.index.projectOnPath(chain.path, {
    lat: scenario.startLat,
    lon: scenario.startLon,
  });
  if (proj && proj.alongM > 0) return proj.alongM;
  return Math.min(chain.path.totalLengthM, CHAIN_BACK_M);
}

export function poseOnChain(chain: RoadChain, alongM: number): Pose {
  return interpolatePath(chain.path, alongM);
}

export function reverseHeading(headingDeg: number): number {
  return (headingDeg + 180) % 360;
}
