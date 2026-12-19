import {
  ClusterId,
  type Gh5,
  type KohraConfig,
  type LatLon,
  type RoadClass,
} from '@kohra/core/contracts';
import type { MatchSnapshot } from '@kohra/core/match';
import type { KnownHazardTarget } from './index';

const EARTH_RADIUS_M = 6_371_008.8;
const DEG_TO_RAD = Math.PI / 180;

const ELIGIBLE_STOP_CLASSES: ReadonlySet<RoadClass> = new Set([
  'motorway',
  'trunk',
  'primary',
  'secondary',
  'tertiary',
  'unclassified',
]);

export function haversineM(a: LatLon, b: LatLon): number {
  const lat1 = a.lat * DEG_TO_RAD;
  const lat2 = b.lat * DEG_TO_RAD;
  const dLat = (b.lat - a.lat) * DEG_TO_RAD;
  const dLon = (b.lon - a.lon) * DEG_TO_RAD;
  const sinLat = Math.sin(dLat / 2);
  const sinLon = Math.sin(dLon / 2);
  const h = sinLat * sinLat + Math.cos(lat1) * Math.cos(lat2) * sinLon * sinLon;
  return 2 * EARTH_RADIUS_M * Math.atan2(Math.sqrt(h), Math.sqrt(Math.max(0, 1 - h)));
}

export function resolveEffectiveCls(match: MatchSnapshot, cfg: KohraConfig): RoadClass | null {
  if (match.inTestArea) return match.effectiveCls ?? cfg.test.roadClass;
  return match.effectiveCls ?? match.match?.cls ?? null;
}

export function isEligibleRoadClass(cls: RoadClass): boolean {
  return ELIGIBLE_STOP_CLASSES.has(cls);
}

function targetDistanceForQueue(
  target: KnownHazardTarget,
  match: MatchSnapshot,
  nowMs: number,
  cfg: KohraConfig,
): number | null {
  if (target.layer !== null && match.match !== null && target.layer !== match.match.layer) {
    return null;
  }
  if (
    target.alongPathM !== null &&
    target.alongPathM > 0 &&
    target.alongPathM <= cfg.queue.aheadM
  ) {
    return target.alongPathM;
  }
  if (
    target.alertedAtMs !== null &&
    nowMs - target.alertedAtMs >= 0 &&
    nowMs - target.alertedAtMs <= cfg.queue.alertWindowS * 1000 &&
    target.warnDistM !== null &&
    target.warnDistM > 0 &&
    (target.alongPathM === null || target.alongPathM > 0)
  ) {
    const dist = target.distanceM ?? target.alongPathM;
    if (dist !== null && dist >= 0 && dist <= cfg.queue.alertDistFactor * target.warnDistM) {
      return dist;
    }
  }
  return null;
}

export function findQueueAheadTarget(
  knownHazards: readonly KnownHazardTarget[],
  match: MatchSnapshot,
  nowMs: number,
  cfg: KohraConfig,
  ownHz: string | null = null,
): KnownHazardTarget | null {
  let best: KnownHazardTarget | null = null;
  let bestDist = Infinity;
  const ownClusterId = ownHz === null ? null : `C-${ownHz}`;

  for (const target of knownHazards) {
    if (ownHz !== null && (target.ref === ownHz || target.ref === ownClusterId)) {
      continue;
    }
    const dist = targetDistanceForQueue(target, match, nowMs, cfg);
    if (dist === null) continue;
    if (
      best === null ||
      dist < bestDist ||
      (dist === bestDist && target.ref.startsWith('C-') && !best.ref.startsWith('C-')) ||
      (dist === bestDist &&
        target.ref.startsWith('C-') === best.ref.startsWith('C-') &&
        target.ref < best.ref)
    ) {
      best = target;
      bestDist = dist;
    }
  }

  return best;
}

export interface MergeClusterMatch {
  readonly ref: ClusterId;
  readonly home: Gh5;
}

function mergeDistanceM(
  target: KnownHazardTarget,
  match: MatchSnapshot,
  cfg: KohraConfig,
): number | null {
  if (target.alongPathM !== null) {
    if (target.layer !== null && match.match !== null && target.layer !== match.match.layer) {
      return null;
    }
    const dist = Math.abs(target.alongPathM);
    return dist <= cfg.rel.placeMergeM ? dist : null;
  }
  if (
    match.match !== null &&
    target.way === match.match.way &&
    target.dir === match.match.dir &&
    target.layer === match.match.layer &&
    target.distanceM !== null &&
    target.distanceM <= cfg.rel.placeMergeM
  ) {
    return target.distanceM;
  }
  return null;
}

export function findMergeCluster(
  knownHazards: readonly KnownHazardTarget[],
  match: MatchSnapshot,
  cfg: KohraConfig,
  ownHz: string | null = null,
): MergeClusterMatch | null {
  let best: MergeClusterMatch | null = null;
  let bestDist = Infinity;
  const ownClusterId = ownHz === null ? null : `C-${ownHz}`;

  for (const target of knownHazards) {
    if (ownClusterId !== null && target.ref === ownClusterId) continue;
    const parsedId = ClusterId.safeParse(target.ref);
    if (!parsedId.success) continue;
    const dist = mergeDistanceM(target, match, cfg);
    if (dist === null) continue;
    if (best === null || dist < bestDist || (dist === bestDist && parsedId.data < best.ref)) {
      best = { ref: parsedId.data, home: target.home };
      bestDist = dist;
    }
  }

  return best;
}
