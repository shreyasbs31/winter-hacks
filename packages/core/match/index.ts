import type {
  EventRoad,
  Gh5,
  KohraConfig,
  LatLon,
  RoadClass,
  RoadDir,
  RoadTile,
  TileStop,
  TileStopKind,
} from '@kohra/core/contracts';
import { createGreedyMatcherImpl } from './greedy';
import { createRoadIndexImpl } from './index-data';
import { buildLookAheadPathImpl } from './path';
import { evaluateStopContextImpl } from './stop-context';

export { encodeGh5 } from './geohash';
export { angularDiffDeg, bearingDeg, distanceM } from './geo';
export { decodePolyline6 } from './polyline';
export { traceBack, traceWaysOf, type RoadAnchor, type TraceWay, type TraceWays } from './trace';

/** Matched road segment and position along it in the direction of travel (`TD 9.1`). */
export interface RoadMatch {
  readonly way: number;
  readonly dir: RoadDir;
  readonly sM: number;
  readonly lateralM: number;
  readonly cls: RoadClass;
  readonly layer: number;
  readonly bridge: boolean;
  readonly tunnel: boolean;
  readonly link: boolean;
  readonly name: string | null;
  readonly speedLimitKmh: number | null;
  readonly wayLengthM: number;
  readonly segmentHeadingDeg: number;
}

export interface PathSegmentRef {
  readonly way: number;
  readonly dir: RoadDir;
  readonly layer: number;
  readonly cls: RoadClass;
  readonly startAlongM: number;
  readonly endAlongM: number;
  readonly startS: number;
  readonly endS: number;
}

export interface LookAheadPoint {
  readonly lat: number;
  readonly lon: number;
  readonly alongM: number;
}

/** Most probable path up to `path.lengthM` (3 km) ahead (`FR-CTX-03`, `TD 9.2`). */
export interface LookAheadPath {
  readonly points: readonly LookAheadPoint[];
  readonly segments: readonly PathSegmentRef[];
  readonly totalLengthM: number;
}

/** Whether a stop at the current matched position is explained by road context (`FR-CTX-04`, `TD 8.5`). */
export type StopContext =
  | { readonly expected: false }
  | {
      readonly expected: true;
      readonly reason: TileStopKind | 'low_speed_road' | 'off_road';
      readonly stop?: TileStop;
      readonly distanceM?: number;
    };

/** Bounding box for `data/test-areas.json` (`FR-SIM-10`). */
export interface TestAreaBox {
  readonly id: string;
  readonly name: string;
  readonly minLat: number;
  readonly maxLat: number;
  readonly minLon: number;
  readonly maxLon: number;
}

/** One-shot road snap candidate for console `TEAM_ON` marker placement (`TD 13.1`). */
export interface WaySnapCandidate {
  readonly match: RoadMatch;
  readonly allowedDirs: readonly RoadDir[];
  readonly pos: LatLon;
}

export interface MatchInput {
  readonly lat: number;
  readonly lon: number;
  readonly accM: number;
  readonly speedMs: number;
  readonly headingDeg: number | null;
  readonly tMs: number;
}

export interface MatchSnapshot {
  readonly match: RoadMatch | null;
  readonly path: LookAheadPath | null;
  readonly stopContext: StopContext;
  readonly inTestArea: boolean;
  readonly effectiveCls: RoadClass | null;
  readonly hasTileCoverage: boolean;
}

export interface PathProjection {
  readonly alongM: number;
  readonly lateralM: number;
  readonly pathHeadingDeg: number;
  readonly layer: number;
  readonly way: number;
  readonly dir: RoadDir;
}

/** Immutable spatial index and road graph built from loaded `RoadTile`s. */
export interface RoadIndex {
  hasTile(gh5: Gh5): boolean;
  snapPoint(pos: LatLon, maxRadiusM?: number): readonly WaySnapCandidate[];
  projectOnPath(path: LookAheadPath, pos: LatLon): PathProjection | null;
  /** Tile `o` for a loaded way: 0 two-way, ±1 one-way. Null when the way is not loaded. */
  oneWayOf(way: number): -1 | 0 | 1 | null;
}

/** Stateful map matcher owning the held segment, hysteresis counters, and cached look-ahead path. */
export interface RoadMatcher {
  updateTiles(tiles: readonly RoadTile[]): void;
  matchFix(input: MatchInput): MatchSnapshot;
  current(): MatchSnapshot;
  index(): RoadIndex;
  reset(): void;
}

export interface GreedyMatcherOptions {
  readonly tiles?: readonly RoadTile[];
  readonly testAreas?: readonly TestAreaBox[];
  readonly testAreasEnabled?: boolean;
  readonly cfg?: KohraConfig;
}

/** Converts an internal `RoadMatch` into the strict contract `EventRoad` payload shape. */
export function toEventRoad(match: RoadMatch): EventRoad {
  return {
    way: match.way,
    dir: match.dir,
    cls: match.cls,
    layer: match.layer,
    s: match.sM,
    name: match.name,
  };
}

/** Checks whether a coordinate lies inside any configured test-area box (`FR-SIM-10`). */
export function isInTestArea(pos: LatLon, boxes: readonly TestAreaBox[]): boolean {
  return boxes.some(
    (box) =>
      pos.lat >= box.minLat &&
      pos.lat <= box.maxLat &&
      pos.lon >= box.minLon &&
      pos.lon <= box.maxLon,
  );
}

/** Builds an R-tree and directed road graph across loaded geohash-5 tiles. */
export function createRoadIndex(tiles: readonly RoadTile[]): RoadIndex {
  return createRoadIndexImpl(tiles).roadIndex;
}

/** Computes the deterministic look-ahead path from a matched segment (`TD 9.2`). */
export function buildLookAheadPath(
  index: RoadIndex,
  match: RoadMatch,
  cfg?: KohraConfig,
): LookAheadPath {
  return buildLookAheadPathImpl(index, match, cfg).path;
}

/** Classifies whether stopping at `match` is expected from nearby map features (`TD 8.5`). */
export function evaluateStopContext(
  index: RoadIndex,
  match: RoadMatch | null,
  inTestArea: boolean,
  cfg?: KohraConfig,
): StopContext {
  return evaluateStopContextImpl(index, match, inTestArea, cfg);
}

/** Creates the P0 greedy matcher with hysteresis (`TD 9.1`, `ADR-18`). */
export function createGreedyMatcher(options?: GreedyMatcherOptions): RoadMatcher {
  return createGreedyMatcherImpl(options);
}
