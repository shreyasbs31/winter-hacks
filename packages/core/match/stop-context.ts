import {
  config,
  type KohraConfig,
  type RoadClass,
  type RoadDir,
  type TileStop,
  type TileStopKind,
} from '@kohra/core/contracts';
import { distanceM } from './geo';
import {
  getRoadIndexData,
  isDirAllowed,
  type IndexedStop,
  type IndexedWay,
  type RoadIndexData,
} from './index-data';
import { buildLookAheadPathFromData } from './path';
import type { RoadIndex, RoadMatch, StopContext } from './index';

const LOW_SPEED_CLASSES = new Set<RoadClass>(['residential', 'service', 'living_street', 'track']);

const JUNCTION_NODE_PROXIMITY_M = 5;

interface StopCandidate {
  readonly stop: TileStop;
  readonly signedDistM: number;
}

export function evaluateStopContextImpl(
  index: RoadIndex,
  match: RoadMatch | null,
  inTestArea: boolean,
  cfg: KohraConfig = config,
): StopContext {
  if (!match) {
    return { expected: true, reason: 'off_road' };
  }
  if (match.lateralM > cfg.ctx.offRoadM) {
    return { expected: true, reason: 'off_road', distanceM: match.lateralM };
  }

  const effectiveCls = inTestArea ? cfg.test.roadClass : match.cls;
  if (LOW_SPEED_CLASSES.has(effectiveCls)) {
    return { expected: true, reason: 'low_speed_road' };
  }

  const data = getRoadIndexData(index);
  if (!data) {
    return { expected: false };
  }

  const currentWay = data.waysById.get(match.way);
  if (!currentWay) {
    return { expected: false };
  }

  const candidates = collectNearbyStops(data, currentWay, match, cfg);
  let best: StopCandidate | null = null;

  for (const cand of candidates) {
    if (!matchesStopWindow(cand.stop.k, cand.signedDistM, cfg)) continue;
    if (!best || isCloserStop(cand, best)) {
      best = cand;
    }
  }

  if (!best) {
    return { expected: false };
  }

  return {
    expected: true,
    reason: best.stop.k,
    stop: best.stop,
    distanceM: Math.abs(best.signedDistM),
  };
}

function collectNearbyStops(
  data: RoadIndexData,
  currentWay: IndexedWay,
  match: RoadMatch,
  cfg: KohraConfig,
): readonly StopCandidate[] {
  const maxAheadM = Math.max(
    cfg.ctx.signalAheadM,
    cfg.ctx.junctionM,
    cfg.ctx.roundaboutM,
    cfg.ctx.tollAheadM,
    cfg.ctx.crossingAheadM,
    cfg.ctx.busStopM,
    cfg.ctx.fuelParkingM,
  );
  const maxBehindM = Math.max(
    cfg.ctx.signalBehindM,
    cfg.ctx.junctionM,
    cfg.ctx.roundaboutM,
    cfg.ctx.busStopM,
    cfg.ctx.fuelParkingM,
  );

  const out: StopCandidate[] = [];
  const seen = new Set<TileStop>();

  const pushUnique = (stop: TileStop, signedDistM: number): void => {
    if (seen.has(stop)) return;
    seen.add(stop);
    out.push({ stop, signedDistM });
  };

  for (const indexed of data.stopsByWay.get(currentWay.id) ?? []) {
    const signedDistM = stopSInDir(indexed, currentWay, match.dir) - match.sM;
    pushUnique(indexed.stop, signedDistM);
  }

  const aheadPath = buildLookAheadPathFromData(data, match, cfg, maxAheadM).path;
  for (let i = 1; i < aheadPath.segments.length; i += 1) {
    const seg = aheadPath.segments[i];
    if (!seg) continue;
    const way = data.waysById.get(seg.way);
    if (!way) continue;
    for (const indexed of data.stopsByWay.get(way.id) ?? []) {
      const stopS = stopSInDir(indexed, way, seg.dir);
      if (stopS >= seg.startS - 1e-6 && stopS <= seg.endS + 1e-6) {
        pushUnique(indexed.stop, seg.startAlongM + (stopS - seg.startS));
      }
    }
  }

  for (const seg of aheadPath.segments) {
    const segWay = data.waysById.get(seg.way);
    if (!segWay) continue;
    const endNode = seg.dir === 1 ? segWay.endPoint : segWay.startPoint;
    if (!endNode) continue;
    const distToEndNode = seg.endAlongM;
    if (distToEndNode > maxAheadM) continue;
    const linkedIds = seg.dir === 1 ? segWay.nx : segWay.pv;
    for (const linkedId of linkedIds) {
      if (linkedId === segWay.id) continue;
      for (const indexed of data.stopsByWay.get(linkedId) ?? []) {
        if (
          distanceM(endNode, { lat: indexed.stop.lat, lon: indexed.stop.lon }) <=
          JUNCTION_NODE_PROXIMITY_M
        ) {
          pushUnique(indexed.stop, distToEndNode);
        }
      }
    }
  }

  if (match.sM < maxBehindM) {
    collectBehindStops(data, currentWay, match.dir, match.sM, maxBehindM, pushUnique);
  }

  const entryNode = match.dir === 1 ? currentWay.startPoint : currentWay.endPoint;
  if (entryNode && match.sM <= maxBehindM) {
    const backIds = match.dir === 1 ? currentWay.pv : currentWay.nx;
    for (const backId of backIds) {
      if (backId === currentWay.id) continue;
      for (const indexed of data.stopsByWay.get(backId) ?? []) {
        if (
          distanceM(entryNode, { lat: indexed.stop.lat, lon: indexed.stop.lon }) <=
          JUNCTION_NODE_PROXIMITY_M
        ) {
          pushUnique(indexed.stop, -match.sM);
        }
      }
    }
  }

  return out;
}

function collectBehindStops(
  data: RoadIndexData,
  startWay: IndexedWay,
  startDir: RoadDir,
  startSM: number,
  maxBehindM: number,
  pushUnique: (stop: TileStop, signedDistM: number) => void,
): void {
  const visited = new Set<string>([`${startWay.id}:${startDir}`]);
  const queue: { readonly way: IndexedWay; readonly dir: RoadDir; readonly distToExitM: number }[] =
    [{ way: startWay, dir: startDir, distToExitM: startSM }];

  while (queue.length > 0) {
    const current = queue.shift();
    if (!current) break;

    const entryNode = current.dir === 1 ? current.way.startPoint : current.way.endPoint;
    if (!entryNode) continue;

    const incomingIds = current.dir === 1 ? current.way.pv : current.way.nx;
    for (const prevId of incomingIds) {
      const prevWay = data.waysById.get(prevId);
      if (!prevWay || !prevWay.startPoint || !prevWay.endPoint) continue;
      if (prevWay.layer !== current.way.layer) continue;

      const dEnd = distanceM(entryNode, prevWay.endPoint);
      const dStart = distanceM(entryNode, prevWay.startPoint);
      const prevDir: RoadDir = dEnd <= dStart ? 1 : -1;
      if (!isDirAllowed(prevWay.o, prevDir)) continue;

      const key = `${prevWay.id}:${prevDir}`;
      if (visited.has(key)) continue;
      visited.add(key);

      for (const indexed of data.stopsByWay.get(prevWay.id) ?? []) {
        const stopS = stopSInDir(indexed, prevWay, prevDir);
        const behindDist = current.distToExitM + (prevWay.lengthM - stopS);
        if (behindDist <= maxBehindM + 1e-6) {
          pushUnique(indexed.stop, -behindDist);
        }
      }

      const nextDistToExit = current.distToExitM + prevWay.lengthM;
      if (nextDistToExit < maxBehindM) {
        queue.push({ way: prevWay, dir: prevDir, distToExitM: nextDistToExit });
      }
    }
  }
}

function stopSInDir(indexed: IndexedStop, way: IndexedWay, dir: RoadDir): number {
  return dir === 1
    ? indexed.projSForward
    : Math.max(0, Math.min(way.lengthM, way.lengthM - indexed.projSForward));
}

function matchesStopWindow(kind: TileStopKind, d: number, cfg: KohraConfig): boolean {
  switch (kind) {
    case 'sig':
    case 'stop':
    case 'give':
      return d >= -cfg.ctx.signalBehindM && d <= cfg.ctx.signalAheadM;
    case 'junc':
      return Math.abs(d) <= cfg.ctx.junctionM;
    case 'rnd':
      return Math.abs(d) <= cfg.ctx.roundaboutM;
    case 'toll':
      return d >= 0 && d <= cfg.ctx.tollAheadM;
    case 'xing':
      return d >= 0 && d <= cfg.ctx.crossingAheadM;
    case 'bus':
      return Math.abs(d) <= cfg.ctx.busStopM;
    case 'fuel':
    case 'park':
      return Math.abs(d) <= cfg.ctx.fuelParkingM;
    default: {
      const _exhaustive: never = kind;
      return _exhaustive;
    }
  }
}

function isCloserStop(a: StopCandidate, b: StopCandidate): boolean {
  const absA = Math.abs(a.signedDistM);
  const absB = Math.abs(b.signedDistM);
  if (Math.abs(absA - absB) > 1e-6) return absA < absB;
  if (a.signedDistM >= 0 && b.signedDistM < 0) return true;
  if (b.signedDistM >= 0 && a.signedDistM < 0) return false;
  return a.stop.k < b.stop.k;
}
