import {
  config,
  type AlertLevel,
  type ClusterId,
  type ClusterKind,
  type EventRef,
  type EventWithSts,
  type Gh5,
  type Hz,
  type HzPayload,
  type ResponderEventWithSts,
  type RoadClass,
  type RoadDir,
  type TileCluster,
  type TileState,
  type VehicleProfile,
} from '@kohra/core/contracts';
import type { LookAheadPath, RoadIndex } from '@kohra/core/match';
import type { ClipId } from '../i18n';
import type { DebugHazardRow } from './state';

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

export function stoppingDistanceM(speedMs: number, profile: VehicleProfile): number {
  const t = config.phys.reactionS[profile];
  const a = config.phys.brakeMs2[profile];
  return speedMs * t + (speedMs * speedMs) / (2 * a);
}

export function vsafeKmh(
  visibilityM: number,
  profile: VehicleProfile,
  speedLimitKmh: number | null,
): number {
  const t = config.phys.reactionS[profile];
  const a = config.phys.brakeMs2[profile];
  const clampedVis = Math.max(0, visibilityM);
  const vMs = a * (-t + Math.sqrt(t * t + (2 * clampedVis) / a));
  const rawKmh = vMs * 3.6;
  const capped = speedLimitKmh === null ? rawKmh : Math.min(rawKmh, speedLimitKmh);
  return Math.floor(capped / config.advice.stepKmh) * config.advice.stepKmh;
}

export interface FogHysteresisState {
  readonly fogMode: boolean;
  readonly clearSinceMs: number | null;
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

export interface HeldFastHazard {
  readonly id: Hz;
  readonly home: Gh5;
  readonly gh5: Gh5;
  readonly type: 'HARD_BRAKE' | 'STOPPED' | 'CRASH' | 'TEAM';
  readonly gradual: boolean;
  readonly lat: number;
  readonly lon: number;
  readonly way: number | null;
  readonly dir: RoadDir | null;
  readonly layer: number | null;
  readonly cls: RoadClass | null;
  readonly s: number | null;
  readonly hdg: number;
  readonly eventTMs: number;
  readonly receivedAtMs: number;
  readonly updatedAtMs: number;
  readonly expiresAtMs: number;
}

export interface HeldCluster {
  readonly cluster: TileCluster;
  readonly home: Gh5;
  readonly receivedAtMs: number;
}

export interface RelayPlace {
  readonly ref: EventRef;
  readonly home: Gh5;
  readonly gh5: Gh5;
  readonly source: 'fast' | 'state';
  readonly lvl: AlertLevel;
  readonly kind: ClusterKind | 'OLD';
  readonly isOldOffline: boolean;
  readonly lat: number;
  readonly lon: number;
  readonly way: number | null;
  readonly dir: RoadDir | null;
  readonly layer: number | null;
  readonly cls: RoadClass | null;
  readonly hdg: number | null;
  readonly eventTMs: number;
  readonly receivedAtMs: number;
  readonly expiresAtMs: number;
  readonly hzs: readonly Hz[];
}

export function fastHazardExpiryMs(payload: EventWithSts | ResponderEventWithSts): number {
  if (payload.type === 'TEAM_ON') {
    return payload.until ?? payload.t + config.ttl.teamDefaultMin * 60_000;
  }
  if (payload.type === 'HARD_BRAKE') {
    return payload.t + config.ttl.amberS * 1000;
  }
  if (payload.type === 'CRASH') {
    return payload.t + config.ttl.crashS * 1000;
  }
  return payload.t + config.ttl.redS * 1000;
}

export function isSameHazardType(
  payload: HzPayload,
): payload is
  | Extract<EventWithSts, { type: 'HARD_BRAKE' | 'STOPPED' | 'CRASH' }>
  | (ResponderEventWithSts & { type: 'TEAM_ON' }) {
  return (
    payload.type === 'HARD_BRAKE' ||
    payload.type === 'STOPPED' ||
    payload.type === 'CRASH' ||
    payload.type === 'TEAM_ON'
  );
}

export function haversineDistanceM(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const r = 6_371_000;
  const toRad = Math.PI / 180;
  const dLat = (lat2 - lat1) * toRad;
  const dLon = (lon2 - lon1) * toRad;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(lat1 * toRad) * Math.cos(lat2 * toRad) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
  return 2 * r * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function angularDiffDeg(a: number, b: number): number {
  const d = Math.abs(((a - b) % 360) + 360) % 360;
  return d > 180 ? 360 - d : d;
}

export function mergeRelayPlaces(opts: {
  readonly clusters: ReadonlyMap<ClusterId, HeldCluster>;
  readonly fastHazards: ReadonlyMap<Hz, HeldFastHazard>;
  readonly levelOf?: (hazard: HeldFastHazard) => AlertLevel;
  readonly ownHz: Hz | null;
  readonly isOnline: boolean;
  readonly offlineSinceMs: number | null;
  readonly nowMs: number;
}): RelayPlace[] {
  const places: RelayPlace[] = [];

  for (const [, entry] of opts.clusters) {
    const c = entry.cluster;
    if (opts.ownHz && c.hzs.includes(opts.ownHz)) continue;
    if (c.state !== 'ACTIVE') continue;

    let lvl: AlertLevel = c.lvl;
    let kind: ClusterKind | 'OLD' = c.kind;
    let isOldOffline = false;

    if (!opts.isOnline && opts.offlineSinceMs !== null) {
      const refTime = Math.max(c.updated, opts.offlineSinceMs);
      const ageS = (opts.nowMs - refTime) / 1000;
      if (ageS > config.cache.dropS) continue;
      if (ageS > config.cache.oldS) {
        lvl = 'AMBER';
        kind = 'OLD';
        isOldOffline = true;
      }
    } else if (opts.nowMs > c.expires) {
      continue;
    }

    places.push({
      ref: c.id,
      home: entry.home,
      gh5: entry.home,
      source: 'state',
      lvl,
      kind,
      isOldOffline,
      lat: c.tail.lat,
      lon: c.tail.lon,
      way: c.tail.way,
      dir: c.tail.dir,
      layer: c.tail.layer,
      cls: c.road.cls,
      hdg: null,
      eventTMs: c.updated,
      receivedAtMs: entry.receivedAtMs,
      expiresAtMs: c.expires,
      hzs: c.hzs,
    });
  }

  for (const [hz, fh] of opts.fastHazards) {
    if (opts.ownHz && hz === opts.ownHz) continue;

    const level = opts.levelOf?.(fh);
    if (!level) continue;
    let lvl = level;
    let kind: ClusterKind | 'OLD' = fh.type;
    let isOldOffline = false;

    if (!opts.isOnline && opts.offlineSinceMs !== null) {
      const refTime = Math.max(fh.updatedAtMs, opts.offlineSinceMs);
      const ageS = (opts.nowMs - refTime) / 1000;
      if (ageS > config.cache.dropS) continue;
      if (ageS > config.cache.oldS) {
        lvl = 'AMBER';
        kind = 'OLD';
        isOldOffline = true;
      }
    } else if (opts.nowMs > fh.expiresAtMs) {
      continue;
    }

    const mergedIndex = places.findIndex((p) => {
      if (p.hzs.includes(hz)) return true;
      if (
        p.way !== null &&
        fh.way !== null &&
        p.way === fh.way &&
        p.dir === fh.dir &&
        p.layer === fh.layer
      ) {
        return haversineDistanceM(p.lat, p.lon, fh.lat, fh.lon) <= config.rel.placeMergeM;
      }
      return false;
    });

    if (mergedIndex >= 0) {
      const existing = places[mergedIndex];
      if (existing && LEVEL_RANK[lvl] > LEVEL_RANK[existing.lvl]) {
        places[mergedIndex] = { ...existing, lvl, kind };
      }
      continue;
    }

    places.push({
      ref: hz,
      home: fh.home,
      gh5: fh.gh5,
      source: 'fast',
      lvl,
      kind,
      isOldOffline,
      lat: fh.lat,
      lon: fh.lon,
      way: fh.way,
      dir: fh.dir,
      layer: fh.layer,
      cls: fh.cls,
      hdg: fh.hdg,
      eventTMs: fh.eventTMs,
      receivedAtMs: fh.receivedAtMs,
      expiresAtMs: fh.expiresAtMs,
      hzs: [hz],
    });
  }

  return places;
}

export interface EvaluatedPlace {
  readonly place: RelayPlace;
  readonly relevant: boolean;
  readonly reason: string;
  readonly alongM: number | null;
  readonly warnDistM: number;
}

export function evaluatePlaces(opts: {
  readonly places: readonly RelayPlace[];
  readonly path: LookAheadPath | null;
  readonly index: RoadIndex | null;
  readonly effectiveCls: RoadClass | null;
  readonly speedMs: number;
  readonly profile: VehicleProfile;
  readonly inTestArea: boolean;
}): {
  readonly best: EvaluatedPlace | null;
  readonly rows: readonly DebugHazardRow[];
  readonly behindDismissedRefs: readonly EventRef[];
} {
  const speedKmh = opts.speedMs * 3.6;
  const rows: DebugHazardRow[] = [];
  const behindDismissedRefs: EventRef[] = [];
  let best: EvaluatedPlace | null = null;

  for (const place of opts.places) {
    const leadS = config.rel.leadS[opts.profile][place.lvl];
    const minDist = config.rel.minDistM[place.lvl];
    const warnDistM = Math.min(config.rel.maxDistM, Math.max(minDist, opts.speedMs * leadS));

    if (!opts.path || !opts.index) {
      rows.push({
        id: place.ref,
        source: place.source,
        lvl: place.lvl,
        kind: place.kind,
        relevant: false,
        reason: 'no_path',
        distM: null,
        expiresAtMs: place.expiresAtMs,
      });
      continue;
    }

    const proj = opts.index.projectOnPath(opts.path, { lat: place.lat, lon: place.lon });
    if (!proj) {
      rows.push({
        id: place.ref,
        source: place.source,
        lvl: place.lvl,
        kind: place.kind,
        relevant: false,
        reason: 'off_path',
        distM: null,
        expiresAtMs: place.expiresAtMs,
      });
      continue;
    }

    if (proj.alongM < -config.alert.dismissBehindM) {
      behindDismissedRefs.push(place.ref);
    }

    let reason = 'ok';
    let relevant = true;

    if (proj.lateralM > config.rel.lateralM) {
      relevant = false;
      reason = `lateral>${config.rel.lateralM}m`;
    } else if (place.layer !== null && proj.layer !== place.layer) {
      relevant = false;
      reason = 'layer_mismatch';
    } else if (place.way !== null && place.dir !== null) {
      if (place.way !== proj.way || place.dir !== proj.dir) {
        relevant = false;
        reason = 'wrong_way_or_dir';
      }
    } else if (place.hdg !== null) {
      if (angularDiffDeg(place.hdg, proj.pathHeadingDeg) >= config.rel.headingUnknownRoadDeg) {
        relevant = false;
        reason = 'heading_mismatch';
      }
    }

    if (relevant && proj.alongM <= 0) {
      relevant = false;
      reason = 'behind';
    } else if (relevant && speedKmh < config.rel.minFollowerKmh) {
      relevant = false;
      reason = `speed<${config.rel.minFollowerKmh}`;
    } else if (
      relevant &&
      !opts.inTestArea &&
      place.cls !== null &&
      LOW_SPEED_CLASSES.has(place.cls) &&
      place.lvl !== 'RED_PLUS'
    ) {
      relevant = false;
      reason = 'low_speed_road';
    } else if (relevant && proj.alongM > warnDistM) {
      relevant = false;
      reason = `out_of_window(${Math.round(proj.alongM)}>${Math.round(warnDistM)})`;
    }

    rows.push({
      id: place.ref,
      source: place.source,
      lvl: place.lvl,
      kind: place.kind,
      relevant,
      reason,
      distM: Math.round(proj.alongM),
      expiresAtMs: place.expiresAtMs,
    });

    if (relevant) {
      if (
        !best ||
        LEVEL_RANK[place.lvl] > LEVEL_RANK[best.place.lvl] ||
        (LEVEL_RANK[place.lvl] === LEVEL_RANK[best.place.lvl] &&
          best.alongM !== null &&
          proj.alongM < best.alongM)
      ) {
        best = { place, relevant: true, reason: 'ok', alongM: proj.alongM, warnDistM };
      }
    }
  }

  return { best, rows, behindDismissedRefs };
}

export function selectDistanceBucket(distM: number): 1000 | 500 | 300 | 200 | 100 | null {
  for (const b of config.alert.bucketsM) {
    if (distM >= b) return b;
  }
  return null;
}

export function beepIntervalMs(lvl: AlertLevel, distM: number): number | null {
  if (lvl === 'AMBER' && distM > config.alert.amberBeepFromM) return null;
  if (distM <= 100) return config.alert.beepMsAt100;
  if (distM >= 500) return config.alert.beepMsAt500;
  return Math.round(
    config.alert.beepMsAt100 +
      ((distM - 100) / 400) * (config.alert.beepMsAt500 - config.alert.beepMsAt100),
  );
}

export function pickAlertClip(
  kind: ClusterKind | 'OLD',
  bucket: 1000 | 500 | 300 | 200 | 100 | null,
  gpsDegraded: boolean,
): ClipId {
  if (kind === 'OLD') return 'amber_old';
  if (kind === 'HARD_BRAKE') return 'amber_brake';
  if (kind === 'SLOW') return 'amber_slow';
  if (kind === 'TEAM') return 'red_responder';
  if (kind === 'CRASH') {
    return gpsDegraded || bucket === null ? 'red_crash_nodist' : `red_crash_${bucket}`;
  }
  return gpsDegraded || bucket === null ? 'red_stop_nodist' : `red_stop_${bucket}`;
}

export function buildTileStateFromSnapshot(raw: TileState): readonly TileCluster[] {
  return raw.clusters;
}
