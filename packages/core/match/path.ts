import { config, type KohraConfig, type LatLon, type RoadDir } from '@kohra/core/contracts';
import { angularDiffDeg, bearingDeg, distanceM, interpolateLatLon, reverseHeadingDeg } from './geo';
import { getRoadIndexData, isDirAllowed, type IndexedWay, type RoadIndexData } from './index-data';
import type { LookAheadPath, LookAheadPoint, PathSegmentRef, RoadIndex, RoadMatch } from './index';

interface DirectedEdge {
  readonly from: LatLon;
  readonly to: LatLon;
  readonly lengthM: number;
  readonly startS: number;
  readonly endS: number;
  readonly headingDeg: number;
}

interface ContinuationCandidate {
  readonly way: IndexedWay;
  readonly dir: RoadDir;
  readonly sameName: boolean;
  readonly sameOrHigherCls: boolean;
  readonly turnDeg: number;
}

export interface BuiltPathResult {
  readonly path: LookAheadPath;
  readonly reachedLimit: boolean;
}

export function buildLookAheadPathImpl(
  index: RoadIndex,
  match: RoadMatch,
  cfg: KohraConfig = config,
  maxLengthOverrideM?: number,
): BuiltPathResult {
  const data = getRoadIndexData(index);
  if (!data) {
    return { path: { points: [], segments: [], totalLengthM: 0 }, reachedLimit: false };
  }
  return buildLookAheadPathFromData(data, match, cfg, maxLengthOverrideM);
}

export function buildLookAheadPathFromData(
  data: RoadIndexData,
  match: RoadMatch,
  cfg: KohraConfig = config,
  maxLengthOverrideM?: number,
): BuiltPathResult {
  const startWay = data.waysById.get(match.way);
  if (!startWay || startWay.segments.length === 0) {
    return { path: { points: [], segments: [], totalLengthM: 0 }, reachedLimit: false };
  }

  const maxLengthM = maxLengthOverrideM ?? cfg.path.lengthM;
  const points: LookAheadPoint[] = [];
  const segments: PathSegmentRef[] = [];
  const visited = new Set<string>();

  let totalAlongM = 0;
  let curWay: IndexedWay = startWay;
  let curDir: RoadDir = match.dir;
  let curStartS = Math.max(0, Math.min(startWay.lengthM, match.sM));
  let reachedLimit = false;

  while (true) {
    visited.add(`${curWay.id}:${curDir}`);
    const remaining = maxLengthM - totalAlongM;
    if (remaining <= 1e-6) {
      reachedLimit = true;
      break;
    }

    const walk = walkWayForward(curWay, curDir, curStartS, totalAlongM, remaining, points);
    totalAlongM = walk.totalAlongM;

    if (walk.endS > curStartS + 1e-9 || segments.length === 0) {
      segments.push({
        way: curWay.id,
        dir: curDir,
        layer: curWay.layer,
        cls: curWay.cls,
        startAlongM: walk.segStartAlongM,
        endAlongM: totalAlongM,
        startS: curStartS,
        endS: walk.endS,
      });
    }

    if (totalAlongM >= maxLengthM - 1e-6) {
      reachedLimit = true;
      break;
    }

    const next = pickContinuation(data, curWay, curDir, walk.exitHeadingDeg, visited, cfg);
    if (!next) break;

    curWay = next.way;
    curDir = next.dir;
    curStartS = 0;
  }

  return {
    path: {
      points,
      segments,
      totalLengthM: totalAlongM,
    },
    reachedLimit,
  };
}

export function trimLookAheadPath(
  path: LookAheadPath,
  offsetAlongM: number,
  currentSM: number,
): LookAheadPath {
  if (offsetAlongM <= 1e-9) return path;
  if (offsetAlongM >= path.totalLengthM - 1e-9 || path.points.length < 2) {
    return { points: [], segments: [], totalLengthM: 0 };
  }

  const nextPoints: LookAheadPoint[] = [];
  for (let i = 0; i + 1 < path.points.length; i += 1) {
    const a = path.points[i];
    const b = path.points[i + 1];
    if (!a || !b) continue;
    if (b.alongM <= offsetAlongM + 1e-9) continue;

    if (nextPoints.length === 0) {
      if (a.alongM < offsetAlongM - 1e-9) {
        const span = b.alongM - a.alongM;
        const t = span > 1e-9 ? (offsetAlongM - a.alongM) / span : 0;
        const startPos = interpolateLatLon(a, b, t);
        nextPoints.push({ lat: startPos.lat, lon: startPos.lon, alongM: 0 });
      } else {
        nextPoints.push({ lat: a.lat, lon: a.lon, alongM: a.alongM - offsetAlongM });
      }
    }

    nextPoints.push({ lat: b.lat, lon: b.lon, alongM: b.alongM - offsetAlongM });
  }

  const nextSegments: PathSegmentRef[] = [];
  for (const seg of path.segments) {
    if (seg.endAlongM <= offsetAlongM + 1e-9 && seg.endAlongM > seg.startAlongM + 1e-9) {
      continue;
    }
    if (seg.endAlongM < offsetAlongM - 1e-9) continue;

    const clippedStartAlong = Math.max(0, seg.startAlongM - offsetAlongM);
    const clippedEndAlong = Math.max(clippedStartAlong, seg.endAlongM - offsetAlongM);
    const startS =
      nextSegments.length === 0 ? Math.max(seg.startS, Math.min(seg.endS, currentSM)) : seg.startS;

    nextSegments.push({
      ...seg,
      startAlongM: clippedStartAlong,
      endAlongM: clippedEndAlong,
      startS,
    });
  }

  return {
    points: nextPoints,
    segments: nextSegments,
    totalLengthM: Math.max(0, path.totalLengthM - offsetAlongM),
  };
}

function directedEdge(way: IndexedWay, dir: RoadDir, k: number): DirectedEdge | null {
  const count = way.segments.length;
  const seg = dir === 1 ? way.segments[k] : way.segments[count - 1 - k];
  if (!seg) return null;
  if (dir === 1) {
    return {
      from: seg.a,
      to: seg.b,
      lengthM: seg.lengthM,
      startS: seg.cumStartM,
      endS: seg.cumEndM,
      headingDeg: seg.headingForwardDeg,
    };
  }
  return {
    from: seg.b,
    to: seg.a,
    lengthM: seg.lengthM,
    startS: way.lengthM - seg.cumEndM,
    endS: way.lengthM - seg.cumStartM,
    headingDeg: reverseHeadingDeg(seg.headingForwardDeg),
  };
}

function walkWayForward(
  way: IndexedWay,
  dir: RoadDir,
  startS: number,
  startAlongM: number,
  budgetM: number,
  outPoints: LookAheadPoint[],
): {
  readonly segStartAlongM: number;
  readonly totalAlongM: number;
  readonly endS: number;
  readonly exitHeadingDeg: number;
} {
  const count = way.segments.length;
  let totalAlongM = startAlongM;
  let remaining = budgetM;
  let currentS = startS;
  let exitHeadingDeg = 0;

  if (outPoints.length === 0) {
    const startPt = pointAtS(way, dir, startS);
    if (startPt) {
      outPoints.push({ lat: startPt.pos.lat, lon: startPt.pos.lon, alongM: startAlongM });
      exitHeadingDeg = startPt.headingDeg;
    }
  }

  for (let k = 0; k < count; k += 1) {
    const edge = directedEdge(way, dir, k);
    if (!edge) continue;
    exitHeadingDeg = edge.headingDeg;
    if (edge.endS <= startS + 1e-9) continue;

    const effStartS = Math.max(startS, edge.startS);
    const avail = edge.endS - effStartS;
    if (avail <= 1e-9) continue;

    if (outPoints.length === 0) {
      const tStart = edge.lengthM > 1e-9 ? (effStartS - edge.startS) / edge.lengthM : 0;
      const pStart = interpolateLatLon(edge.from, edge.to, tStart);
      outPoints.push({ lat: pStart.lat, lon: pStart.lon, alongM: totalAlongM });
    } else {
      const prevPt = outPoints[outPoints.length - 1];
      const tStart = edge.lengthM > 1e-9 ? (effStartS - edge.startS) / edge.lengthM : 0;
      const pStart = interpolateLatLon(edge.from, edge.to, tStart);
      if (prevPt && distanceM(prevPt, pStart) > 1e-3) {
        outPoints.push({ lat: pStart.lat, lon: pStart.lon, alongM: totalAlongM });
      }
    }

    const take = Math.min(avail, remaining);
    const tEnd = edge.lengthM > 1e-9 ? (effStartS + take - edge.startS) / edge.lengthM : 1;
    const pEnd = take < avail - 1e-9 ? interpolateLatLon(edge.from, edge.to, tEnd) : edge.to;

    totalAlongM += take;
    remaining -= take;
    currentS = effStartS + take;

    const prevPt = outPoints[outPoints.length - 1];
    if (!prevPt || distanceM(prevPt, pEnd) > 1e-4 || take > 1e-4) {
      outPoints.push({ lat: pEnd.lat, lon: pEnd.lon, alongM: totalAlongM });
    }

    if (remaining <= 1e-6) break;
  }

  return {
    segStartAlongM: startAlongM,
    totalAlongM,
    endS: currentS,
    exitHeadingDeg,
  };
}

function pointAtS(
  way: IndexedWay,
  dir: RoadDir,
  s: number,
): { readonly pos: LatLon; readonly headingDeg: number } | null {
  const count = way.segments.length;
  for (let k = 0; k < count; k += 1) {
    const edge = directedEdge(way, dir, k);
    if (!edge) continue;
    if (s <= edge.endS + 1e-9 || k === count - 1) {
      const t = edge.lengthM > 1e-9 ? (s - edge.startS) / edge.lengthM : 0;
      return {
        pos: interpolateLatLon(edge.from, edge.to, t),
        headingDeg: edge.headingDeg,
      };
    }
  }
  return null;
}

export function entryHeadingDeg(way: IndexedWay, dir: RoadDir): number {
  const first = directedEdge(way, dir, 0);
  if (first) return first.headingDeg;
  if (way.startPoint && way.endPoint) {
    return dir === 1
      ? bearingDeg(way.startPoint, way.endPoint)
      : bearingDeg(way.endPoint, way.startPoint);
  }
  return 0;
}

export function resolveEntryDirs(exitPt: LatLon, nextWay: IndexedWay): readonly RoadDir[] {
  if (!nextWay.startPoint || !nextWay.endPoint) return [];
  const dStart = distanceM(exitPt, nextWay.startPoint);
  const dEnd = distanceM(exitPt, nextWay.endPoint);

  if (Math.abs(dStart - dEnd) <= 1e-3) {
    const dirs: RoadDir[] = [];
    if (isDirAllowed(nextWay.o, 1)) dirs.push(1);
    if (isDirAllowed(nextWay.o, -1)) dirs.push(-1);
    return dirs;
  }

  const dir: RoadDir = dStart < dEnd ? 1 : -1;
  return isDirAllowed(nextWay.o, dir) ? [dir] : [];
}

function pickContinuation(
  data: RoadIndexData,
  curWay: IndexedWay,
  curDir: RoadDir,
  exitHeadingDeg: number,
  visited: ReadonlySet<string>,
  cfg: KohraConfig,
): { readonly way: IndexedWay; readonly dir: RoadDir } | null {
  const exitPt = curDir === 1 ? curWay.endPoint : curWay.startPoint;
  if (!exitPt) return null;

  const candidateIds = curDir === 1 ? curWay.nx : curWay.pv;
  let best: ContinuationCandidate | null = null;

  for (const nextId of candidateIds) {
    if (nextId === curWay.id) continue;
    const nextWay = data.waysById.get(nextId);
    if (!nextWay || nextWay.segments.length === 0) continue;
    if (nextWay.link && !curWay.link) continue;

    for (const nextDir of resolveEntryDirs(exitPt, nextWay)) {
      if (visited.has(`${nextWay.id}:${nextDir}`)) continue;
      const turnDeg = angularDiffDeg(exitHeadingDeg, entryHeadingDeg(nextWay, nextDir));
      if (turnDeg >= cfg.path.maxTurnDeg) continue;

      const candidate: ContinuationCandidate = {
        way: nextWay,
        dir: nextDir,
        sameName: curWay.name !== null && nextWay.name !== null && curWay.name === nextWay.name,
        sameOrHigherCls: nextWay.c <= curWay.c,
        turnDeg,
      };

      if (!best || isBetterContinuation(candidate, best)) {
        best = candidate;
      }
    }
  }

  return best ? { way: best.way, dir: best.dir } : null;
}

function isBetterContinuation(a: ContinuationCandidate, b: ContinuationCandidate): boolean {
  if (a.sameName !== b.sameName) return a.sameName;
  if (a.sameOrHigherCls !== b.sameOrHigherCls) return a.sameOrHigherCls;
  if (Math.abs(a.turnDeg - b.turnDeg) > 1e-6) return a.turnDeg < b.turnDeg;
  if (a.way.c !== b.way.c) return a.way.c < b.way.c;
  return a.way.id < b.way.id;
}
