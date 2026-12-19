import {
  config,
  type AlertLevel,
  type RoadClass,
  type RoadDir,
  type VehicleProfile,
} from '../contracts';
import type { LookAheadPath, PathProjection, RoadIndex } from '../match';
import { kmhToMs } from '../physics';

const LOW_SPEED_CLASSES: ReadonlySet<RoadClass> = new Set([
  'residential',
  'service',
  'living_street',
  'track',
]);

const LEVEL_RANK: Readonly<Record<AlertLevel, number>> = {
  AMBER: 1,
  RED: 2,
  RED_PLUS: 3,
};

const EARTH_RADIUS_M = 6_371_008.8;
const DEG_TO_RAD = Math.PI / 180;

export type DistanceBucket = 1000 | 500 | 300 | 200 | 100;

export interface FogHysteresisState {
  readonly fogMode: boolean;
  readonly clearSinceMs: number | null;
}

export interface RelevanceTarget {
  readonly lat: number;
  readonly lon: number;
  readonly way: number | null;
  readonly dir: RoadDir | null;
  readonly layer: number | null;
  readonly cls: RoadClass | null;
  readonly hdg: number | null;
  readonly lvl: AlertLevel;
  /** Tile `o` of the target way: 0 two-way, ±1 one-way. Null when the way is unknown. */
  readonly oneway: -1 | 0 | 1 | null;
}

export interface RelevanceDecision {
  readonly relevant: boolean;
  readonly reason: string;
  readonly alongM: number | null;
  readonly warnDistM: number;
}

export interface MergePoint {
  readonly lat: number;
  readonly lon: number;
  readonly way: number | null;
  readonly dir: RoadDir | null;
  readonly layer: number | null;
}

export interface AlertScheduleState {
  readonly lastBucket: DistanceBucket | null;
  readonly lastVoiceAtMs: number;
  readonly lastDistM: number;
  readonly spokenCount: number;
}

export interface AlertScheduleStep {
  readonly speak: boolean;
  readonly bucket: DistanceBucket | null;
  readonly next: AlertScheduleState;
}

export interface AdviceState {
  readonly overSinceMs: number | null;
  readonly lastAdviceAtMs: number | null;
}

export interface AdviceStep {
  readonly speak: boolean;
  readonly next: AdviceState;
}

function angularDiffDeg(a: number, b: number): number {
  const d = Math.abs((((a - b) % 360) + 360) % 360);
  return d > 180 ? 360 - d : d;
}

function haversineM(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const dLat = (lat2 - lat1) * DEG_TO_RAD;
  const dLon = (lon2 - lon1) * DEG_TO_RAD;
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1 * DEG_TO_RAD) * Math.cos(lat2 * DEG_TO_RAD) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h)));
}

function asDistanceBucket(value: number): DistanceBucket | null {
  if (value === 1000 || value === 500 || value === 300 || value === 200 || value === 100) {
    return value;
  }
  return null;
}

function sameRoad(a: MergePoint, b: MergePoint): boolean {
  return (
    a.way !== null && b.way !== null && a.way === b.way && a.dir === b.dir && a.layer === b.layer
  );
}

function alongPathM(index: RoadIndex, path: LookAheadPath, point: MergePoint): number | null {
  const proj = index.projectOnPath(path, { lat: point.lat, lon: point.lon });
  if (!proj || proj.lateralM > config.rel.lateralM) return null;
  return proj.alongM;
}

function directionOk(target: RelevanceTarget, proj: PathProjection): boolean {
  if (target.way !== null && target.dir !== null) {
    if (target.way !== proj.way || target.dir !== proj.dir) return false;
  } else if (target.hdg !== null) {
    if (angularDiffDeg(target.hdg, proj.pathHeadingDeg) >= config.rel.headingUnknownRoadDeg) {
      return false;
    }
  }

  if (target.oneway === 0 && target.hdg !== null) {
    if (angularDiffDeg(target.hdg, proj.pathHeadingDeg) >= config.rel.headingTwoWayDeg) {
      return false;
    }
  }
  return true;
}

/** Warning distance for one level (FR-RLY-07, TD 9.3). */
export function warningDistanceM(
  speedMs: number,
  profile: VehicleProfile,
  level: AlertLevel,
): number {
  const leadS = config.rel.leadS[profile][level];
  const minDist = config.rel.minDistM[level];
  return Math.min(config.rel.maxDistM, Math.max(minDist, Math.max(0, speedMs) * leadS));
}

/** Largest bucket at most `d`; null below 100 m (FR-ALR-03, Q12). */
export function selectDistanceBucket(distM: number): DistanceBucket | null {
  for (const bucket of config.alert.bucketsM) {
    if (distM >= bucket) return asDistanceBucket(bucket);
  }
  return null;
}

/** Beep interval: none for Amber beyond 200 m; 1/s at 500 m to 4/s at 100 m (FR-ALR-04, Q12). */
export function beepIntervalMs(lvl: AlertLevel, distM: number): number | null {
  if (lvl === 'AMBER' && distM > config.alert.amberBeepFromM) return null;
  if (distM <= 100) return config.alert.beepMsAt100;
  if (distM >= 500) return config.alert.beepMsAt500;
  return Math.round(
    config.alert.beepMsAt100 +
      ((distM - 100) / 400) * (config.alert.beepMsAt500 - config.alert.beepMsAt100),
  );
}

export function stepFogHysteresis(
  state: FogHysteresisState,
  visibilityM: number,
  nowMs: number,
): FogHysteresisState {
  if (visibilityM <= config.fog.onM) {
    return { fogMode: true, clearSinceMs: null };
  }
  if (!state.fogMode) {
    return { fogMode: false, clearSinceMs: null };
  }
  if (visibilityM > config.fog.offM) {
    const clearSince = state.clearSinceMs ?? nowMs;
    const holdMs = config.fog.offHoldMin * 60_000;
    if (nowMs - clearSince >= holdMs) {
      return { fogMode: false, clearSinceMs: null };
    }
    return { fogMode: true, clearSinceMs: clearSince };
  }
  return { fogMode: true, clearSinceMs: null };
}

/** A place past its `expires` is never alerted (TD 21 invariant 9). */
export function isPlaceExpired(nowMs: number, expiresAtMs: number): boolean {
  return nowMs > expiresAtMs;
}

/**
 * Fast-path hazard merges into a cluster when the cluster lists its id, or when the
 * head or tail lies within `rel.placeMergeM` along the look-ahead path. When either
 * point is off the path, merge only on the same way, direction and layer (TD 9.3, Q9).
 */
export function shouldMergeIntoPlace(opts: {
  readonly clusterHzs: readonly string[];
  readonly hazardId: string;
  readonly clusterPoints: readonly MergePoint[];
  readonly hazard: MergePoint;
  readonly path: LookAheadPath | null;
  readonly index: RoadIndex | null;
}): boolean {
  if (opts.clusterHzs.includes(opts.hazardId)) return true;

  if (opts.path && opts.index) {
    const hazardAlong = alongPathM(opts.index, opts.path, opts.hazard);
    if (hazardAlong !== null) {
      for (const point of opts.clusterPoints) {
        const pointAlong = alongPathM(opts.index, opts.path, point);
        if (pointAlong !== null && Math.abs(pointAlong - hazardAlong) <= config.rel.placeMergeM) {
          return true;
        }
      }
    }
  }

  for (const point of opts.clusterPoints) {
    if (
      sameRoad(point, opts.hazard) &&
      haversineM(point.lat, point.lon, opts.hazard.lat, opts.hazard.lon) <= config.rel.placeMergeM
    ) {
      return true;
    }
  }
  return false;
}

/** Path, direction, layer, speed, class and distance-window test (TD 9.3, FR-RLY-06 to 10). */
export function evaluateRelevance(opts: {
  readonly target: RelevanceTarget;
  readonly path: LookAheadPath | null;
  readonly index: RoadIndex | null;
  readonly speedMs: number;
  readonly profile: VehicleProfile;
  readonly inTestArea: boolean;
}): RelevanceDecision {
  const warnDistM = warningDistanceM(opts.speedMs, opts.profile, opts.target.lvl);
  if (!opts.path || !opts.index) {
    return { relevant: false, reason: 'no_path', alongM: null, warnDistM };
  }

  const proj = opts.index.projectOnPath(opts.path, {
    lat: opts.target.lat,
    lon: opts.target.lon,
  });
  if (!proj) {
    return { relevant: false, reason: 'off_path', alongM: null, warnDistM };
  }

  if (proj.lateralM > config.rel.lateralM) {
    return {
      relevant: false,
      reason: `lateral>${config.rel.lateralM}m`,
      alongM: proj.alongM,
      warnDistM,
    };
  }
  if (opts.target.layer !== null && proj.layer !== opts.target.layer) {
    return { relevant: false, reason: 'layer_mismatch', alongM: proj.alongM, warnDistM };
  }
  if (!directionOk(opts.target, proj)) {
    const wayDirMismatch =
      opts.target.way !== null &&
      opts.target.dir !== null &&
      (opts.target.way !== proj.way || opts.target.dir !== proj.dir);
    return {
      relevant: false,
      reason: wayDirMismatch ? 'wrong_way_or_dir' : 'heading_mismatch',
      alongM: proj.alongM,
      warnDistM,
    };
  }
  if (proj.alongM <= 0) {
    return { relevant: false, reason: 'behind', alongM: proj.alongM, warnDistM };
  }
  if (opts.speedMs < kmhToMs(config.rel.minFollowerKmh)) {
    return {
      relevant: false,
      reason: `speed<${config.rel.minFollowerKmh}`,
      alongM: proj.alongM,
      warnDistM,
    };
  }
  if (
    !opts.inTestArea &&
    opts.target.cls !== null &&
    LOW_SPEED_CLASSES.has(opts.target.cls) &&
    opts.target.lvl !== 'RED_PLUS'
  ) {
    return { relevant: false, reason: 'low_speed_road', alongM: proj.alongM, warnDistM };
  }
  if (proj.alongM > warnDistM) {
    return {
      relevant: false,
      reason: `out_of_window(${Math.round(proj.alongM)}>${Math.round(warnDistM)})`,
      alongM: proj.alongM,
      warnDistM,
    };
  }
  return { relevant: true, reason: 'ok', alongM: proj.alongM, warnDistM };
}

export function pickAlertCandidate<T extends { readonly lvl: AlertLevel; readonly alongM: number }>(
  candidates: readonly T[],
): T | null {
  let best: T | null = null;
  for (const candidate of candidates) {
    if (
      !best ||
      LEVEL_RANK[candidate.lvl] > LEVEL_RANK[best.lvl] ||
      (LEVEL_RANK[candidate.lvl] === LEVEL_RANK[best.lvl] && candidate.alongM < best.alongM)
    ) {
      best = candidate;
    }
  }
  return best;
}

export function isDismissedBehind(alongM: number): boolean {
  return alongM < -config.alert.dismissBehindM;
}

function bucketDropped(prev: DistanceBucket | null, next: DistanceBucket | null): boolean {
  if (next === prev) return false;
  if (prev === null) return false;
  return next === null || next < prev;
}

/** First line at once; later lines only on a lower bucket, at least 5 s apart (TD 9.4, Q11, Q12). */
export function stepAlertSchedule(
  prev: AlertScheduleState | null,
  distM: number,
  nowMs: number,
): AlertScheduleStep {
  const bucket = selectDistanceBucket(distM);
  if (!prev) {
    return {
      speak: true,
      bucket,
      next: { lastBucket: bucket, lastVoiceAtMs: nowMs, lastDistM: distM, spokenCount: 1 },
    };
  }

  const minGapMs = config.alert.minVoiceGapS * 1000;
  const tailJump = prev.lastDistM - distM >= config.alert.tailJumpM;
  const speak =
    (bucketDropped(prev.lastBucket, bucket) || (tailJump && bucket !== prev.lastBucket)) &&
    nowMs - prev.lastVoiceAtMs >= minGapMs;

  return {
    speak,
    bucket,
    next: {
      lastBucket: speak ? bucket : prev.lastBucket,
      lastVoiceAtMs: speak ? nowMs : prev.lastVoiceAtMs,
      lastDistM: distM,
      spokenCount: speak ? prev.spokenCount + 1 : prev.spokenCount,
    },
  };
}

/** Fog Mode advice: over safe speed by 10 km/h for 10 s, at most every 180 s (FR-SPD-05). */
export function stepSafeSpeedAdvice(
  state: AdviceState,
  opts: {
    readonly fogMode: boolean;
    readonly alertActive: boolean;
    readonly beaconActive: boolean;
    readonly speedKmh: number;
    readonly safeSpeedKmh: number;
    readonly nowMs: number;
  },
): AdviceStep {
  if (!opts.fogMode || opts.alertActive || opts.beaconActive) {
    return { speak: false, next: { overSinceMs: null, lastAdviceAtMs: state.lastAdviceAtMs } };
  }
  if (opts.speedKmh <= opts.safeSpeedKmh + config.advice.overKmh) {
    return { speak: false, next: { overSinceMs: null, lastAdviceAtMs: state.lastAdviceAtMs } };
  }

  const overSinceMs = state.overSinceMs ?? opts.nowMs;
  const heldLongEnough = opts.nowMs - overSinceMs >= config.advice.holdS * 1000;
  const repeatElapsed =
    state.lastAdviceAtMs === null ||
    opts.nowMs - state.lastAdviceAtMs >= config.advice.repeatS * 1000;
  const clipOk =
    opts.safeSpeedKmh >= config.advice.clipMinKmh && opts.safeSpeedKmh <= config.advice.clipMaxKmh;
  if (heldLongEnough && repeatElapsed && clipOk) {
    return {
      speak: true,
      next: { overSinceMs, lastAdviceAtMs: opts.nowMs },
    };
  }
  return { speak: false, next: { overSinceMs, lastAdviceAtMs: state.lastAdviceAtMs } };
}

export function isLowSpeedClass(cls: RoadClass): boolean {
  return LOW_SPEED_CLASSES.has(cls);
}
