import {
  ROAD_CLASSES,
  config,
  type Gh5,
  type LatLon,
  type RoadClass,
  type RoadDir,
  type RoadTile,
  type TileStop,
  type TileWay,
} from '@kohra/core/contracts';
import RBush, { type BBox } from 'rbush';
import {
  bearingDeg,
  distanceM,
  metersToLatDeg,
  metersToLonDeg,
  projectPointOnSegment,
  projectPointOnSegmentBehind,
  reverseHeadingDeg,
} from './geo';
import { decodePolyline6 } from './polyline';
import type {
  LookAheadPath,
  PathProjection,
  PathSegmentRef,
  RoadIndex,
  RoadMatch,
  WaySnapCandidate,
} from './index';

export interface IndexedSegment {
  readonly wayId: number;
  readonly a: LatLon;
  readonly b: LatLon;
  readonly lengthM: number;
  readonly cumStartM: number;
  readonly cumEndM: number;
  readonly headingForwardDeg: number;
}

export interface IndexedWay {
  readonly id: number;
  readonly c: number;
  readonly cls: RoadClass;
  readonly link: boolean;
  readonly o: -1 | 0 | 1;
  readonly layer: number;
  readonly bridge: boolean;
  readonly tunnel: boolean;
  readonly speedLimitKmh: number | null;
  readonly name: string | null;
  readonly nx: readonly number[];
  readonly pv: readonly number[];
  readonly points: readonly LatLon[];
  readonly segments: readonly IndexedSegment[];
  readonly lengthM: number;
  readonly startPoint: LatLon | null;
  readonly endPoint: LatLon | null;
}

export interface IndexedStop {
  readonly stop: TileStop;
  readonly projSForward: number;
}

export interface SegmentRTreeItem extends BBox {
  readonly wayId: number;
  readonly segIndex: number;
}

export interface WayProjection {
  readonly way: IndexedWay;
  readonly snappedPos: LatLon;
  readonly distM: number;
  readonly forwardSM: number;
  readonly forwardHeadingDeg: number;
}

export interface RoadIndexData {
  readonly tileSet: ReadonlySet<Gh5>;
  readonly waysById: ReadonlyMap<number, IndexedWay>;
  readonly stopsByWay: ReadonlyMap<number, readonly IndexedStop[]>;
  readonly tree: RBush<SegmentRTreeItem>;
  findNearestByWay(pos: LatLon, maxRadiusM: number): readonly WayProjection[];
}

const INDEX_INTERNALS = new WeakMap<RoadIndex, RoadIndexData>();

export function getRoadIndexData(index: RoadIndex): RoadIndexData | undefined {
  return INDEX_INTERNALS.get(index);
}

export function isDirAllowed(o: -1 | 0 | 1, dir: RoadDir): boolean {
  return o === 0 || o === dir;
}

export function allowedDirsForWay(o: -1 | 0 | 1): readonly RoadDir[] {
  if (o === 1) return [1];
  if (o === -1) return [-1];
  return [1, -1];
}

export function buildRoadMatch(proj: WayProjection, dir: RoadDir): RoadMatch {
  const sM =
    dir === 1
      ? proj.forwardSM
      : Math.max(0, Math.min(proj.way.lengthM, proj.way.lengthM - proj.forwardSM));
  const segmentHeadingDeg =
    dir === 1 ? proj.forwardHeadingDeg : reverseHeadingDeg(proj.forwardHeadingDeg);
  return {
    way: proj.way.id,
    dir,
    sM,
    lateralM: proj.distM,
    cls: proj.way.cls,
    layer: proj.way.layer,
    bridge: proj.way.bridge,
    tunnel: proj.way.tunnel,
    link: proj.way.link,
    name: proj.way.name,
    speedLimitKmh: proj.way.speedLimitKmh,
    wayLengthM: proj.way.lengthM,
    segmentHeadingDeg,
  };
}

export function createRoadIndexImpl(tiles: readonly RoadTile[]): {
  readonly roadIndex: RoadIndex;
  readonly data: RoadIndexData;
} {
  const tileSet = new Set<Gh5>();
  const rawWays = new Map<number, TileWay>();
  const seenStops = new Set<string>();
  const rawStops: TileStop[] = [];

  for (const tile of tiles) {
    tileSet.add(tile.gh5);
    for (const way of tile.ways) {
      const existing = rawWays.get(way.id);
      if (!existing) {
        rawWays.set(way.id, {
          ...way,
          nx: uniqueIds(way.nx),
          pv: uniqueIds(way.pv),
        });
      } else {
        rawWays.set(way.id, {
          ...existing,
          nx: uniqueIds([...existing.nx, ...way.nx]),
          pv: uniqueIds([...existing.pv, ...way.pv]),
        });
      }
    }
    for (const stop of tile.stops) {
      const key = `${stop.k}:${stop.w}:${stop.src}:${stop.lat.toFixed(6)}:${stop.lon.toFixed(6)}`;
      if (!seenStops.has(key)) {
        seenStops.add(key);
        rawStops.push(stop);
      }
    }
  }

  const waysById = new Map<number, IndexedWay>();
  const rtreeItems: SegmentRTreeItem[] = [];

  for (const way of rawWays.values()) {
    const indexed = buildIndexedWay(way);
    waysById.set(indexed.id, indexed);
    for (let i = 0; i < indexed.segments.length; i += 1) {
      const seg = indexed.segments[i];
      if (!seg) continue;
      rtreeItems.push({
        minX: Math.min(seg.a.lon, seg.b.lon),
        minY: Math.min(seg.a.lat, seg.b.lat),
        maxX: Math.max(seg.a.lon, seg.b.lon),
        maxY: Math.max(seg.a.lat, seg.b.lat),
        wayId: indexed.id,
        segIndex: i,
      });
    }
  }

  const tree = new RBush<SegmentRTreeItem>();
  tree.load(rtreeItems);

  const stopsByWay = new Map<number, IndexedStop[]>();
  for (const stop of rawStops) {
    const way = waysById.get(stop.w);
    const proj = way ? projectPosOnWay(way, { lat: stop.lat, lon: stop.lon }) : null;
    const entry: IndexedStop = {
      stop,
      projSForward: proj ? proj.forwardSM : 0,
    };
    const bucket = stopsByWay.get(stop.w);
    if (bucket) {
      bucket.push(entry);
    } else {
      stopsByWay.set(stop.w, [entry]);
    }
  }

  const findNearestByWay = (pos: LatLon, maxRadiusM: number): readonly WayProjection[] => {
    if (!Number.isFinite(maxRadiusM) || maxRadiusM < 0) return [];
    const padLat = metersToLatDeg(maxRadiusM) + 1e-6;
    const padLon = metersToLonDeg(maxRadiusM, pos.lat) + 1e-6;
    const hits = tree.search({
      minX: pos.lon - padLon,
      minY: pos.lat - padLat,
      maxX: pos.lon + padLon,
      maxY: pos.lat + padLat,
    });

    const bestByWay = new Map<number, WayProjection>();
    for (const hit of hits) {
      const way = waysById.get(hit.wayId);
      const seg = way?.segments[hit.segIndex];
      if (!way || !seg) continue;

      const proj = projectPointOnSegment(pos, seg.a, seg.b);
      if (proj.distM > maxRadiusM) continue;

      const forwardSM = seg.cumStartM + proj.t * seg.lengthM;
      const existing = bestByWay.get(way.id);
      if (!existing || proj.distM < existing.distM) {
        bestByWay.set(way.id, {
          way,
          snappedPos: proj.pos,
          distM: proj.distM,
          forwardSM,
          forwardHeadingDeg: seg.headingForwardDeg,
        });
      }
    }

    return [...bestByWay.values()].sort((a, b) =>
      a.distM !== b.distM ? a.distM - b.distM : a.way.id - b.way.id,
    );
  };

  const data: RoadIndexData = {
    tileSet,
    waysById,
    stopsByWay,
    tree,
    findNearestByWay,
  };

  const roadIndex: RoadIndex = {
    hasTile(gh5: Gh5): boolean {
      return tileSet.has(gh5);
    },
    snapPoint(pos: LatLon, maxRadiusM?: number): readonly WaySnapCandidate[] {
      const radius = maxRadiusM ?? config.match.radiusM;
      const projections = findNearestByWay(pos, radius);
      return projections.map((proj) => {
        const allowedDirs = allowedDirsForWay(proj.way.o);
        const defaultDir = allowedDirs[0] ?? 1;
        return {
          match: buildRoadMatch(proj, defaultDir),
          allowedDirs,
          pos: proj.snappedPos,
        };
      });
    },
    projectOnPath(path: LookAheadPath, pos: LatLon): PathProjection | null {
      return projectPointOnLookAheadPath(path, pos);
    },
    oneWayOf(way: number): -1 | 0 | 1 | null {
      return waysById.get(way)?.o ?? null;
    },
  };

  INDEX_INTERNALS.set(roadIndex, data);
  return { roadIndex, data };
}

function uniqueIds(ids: readonly number[]): number[] {
  const seen = new Set<number>();
  const out: number[] = [];
  for (const id of ids) {
    if (!seen.has(id)) {
      seen.add(id);
      out.push(id);
    }
  }
  return out;
}

function buildIndexedWay(way: TileWay): IndexedWay {
  const decoded = decodePolyline6(way.g);
  const points: LatLon[] = [];
  for (const pt of decoded) {
    const prev = points[points.length - 1];
    if (!prev || distanceM(prev, pt) > 1e-4) {
      points.push(pt);
    }
  }

  const segments: IndexedSegment[] = [];
  let cumM = 0;
  for (let i = 0; i + 1 < points.length; i += 1) {
    const a = points[i];
    const b = points[i + 1];
    if (!a || !b) continue;
    const lengthM = distanceM(a, b);
    const headingForwardDeg = bearingDeg(a, b);
    segments.push({
      wayId: way.id,
      a,
      b,
      lengthM,
      cumStartM: cumM,
      cumEndM: cumM + lengthM,
      headingForwardDeg,
    });
    cumM += lengthM;
  }

  const cls = ROAD_CLASSES[way.c] ?? 'unclassified';
  return {
    id: way.id,
    c: way.c,
    cls,
    link: way.lnk !== 0,
    o: way.o,
    layer: way.l,
    bridge: way.b !== 0,
    tunnel: way.t !== 0,
    speedLimitKmh: way.ms,
    name: way.n,
    nx: way.nx,
    pv: way.pv,
    points,
    segments,
    lengthM: cumM,
    startPoint: points[0] ?? null,
    endPoint: points[points.length - 1] ?? null,
  };
}

export function projectPosOnWay(way: IndexedWay, pos: LatLon): WayProjection | null {
  let best: WayProjection | null = null;
  for (const seg of way.segments) {
    const proj = projectPointOnSegment(pos, seg.a, seg.b);
    if (!best || proj.distM < best.distM) {
      best = {
        way,
        snappedPos: proj.pos,
        distM: proj.distM,
        forwardSM: seg.cumStartM + proj.t * seg.lengthM,
        forwardHeadingDeg: seg.headingForwardDeg,
      };
    }
  }
  return best;
}

function projectPointOnLookAheadPath(path: LookAheadPath, pos: LatLon): PathProjection | null {
  if (path.points.length < 2 || path.segments.length === 0) return null;

  let bestDistM = Number.POSITIVE_INFINITY;
  let bestAlongM = 0;
  let bestMidAlongM = 0;
  let bestHeadingDeg = 0;
  let lastValidHeading = 0;

  for (let i = 0; i + 1 < path.points.length; i += 1) {
    const a = path.points[i];
    const b = path.points[i + 1];
    if (!a || !b) continue;

    const edgeLen = distanceM(a, b);
    const edgeHeading = edgeLen > 1e-6 ? bearingDeg(a, b) : lastValidHeading;
    if (edgeLen > 1e-6) lastValidHeading = edgeHeading;

    const proj =
      i === 0 ? projectPointOnSegmentBehind(pos, a, b) : projectPointOnSegment(pos, a, b);
    if (proj.distM < bestDistM) {
      bestDistM = proj.distM;
      bestAlongM = a.alongM + proj.t * (b.alongM - a.alongM);
      bestMidAlongM = 0.5 * (a.alongM + b.alongM);
      bestHeadingDeg = edgeHeading;
    }
  }

  const matchedSeg = findSegmentRef(path.segments, bestMidAlongM, bestAlongM);
  if (!matchedSeg) return null;

  return {
    alongM: bestAlongM,
    lateralM: bestDistM,
    pathHeadingDeg: bestHeadingDeg,
    layer: matchedSeg.layer,
    way: matchedSeg.way,
    dir: matchedSeg.dir,
  };
}

function findSegmentRef(
  segments: readonly PathSegmentRef[],
  midAlongM: number,
  alongM: number,
): PathSegmentRef | undefined {
  for (const seg of segments) {
    if (midAlongM >= seg.startAlongM - 1e-6 && midAlongM <= seg.endAlongM + 1e-6) {
      return seg;
    }
  }
  for (const seg of segments) {
    if (alongM >= seg.startAlongM - 1e-6 && alongM <= seg.endAlongM + 1e-6) {
      return seg;
    }
  }
  return segments[0];
}
