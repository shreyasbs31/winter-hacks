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
import { brakingOf, safeSpeedKmh } from '@kohra/core/physics';
import {
  evaluateRelevance,
  isDismissedBehind,
  isPlaceExpired,
  pickAlertCandidate,
  shouldMergeIntoPlace,
  type MergePoint,
} from '@kohra/core/relevance';
import { levelOf, type PlaceBeacon } from '@kohra/core/severity';
import type { ClipId } from '../i18n';
import type { DebugHazardRow } from './state';

const LEVEL_RANK: Readonly<Record<AlertLevel, number>> = {
  AMBER: 1,
  RED: 2,
  RED_PLUS: 3,
};

export {
  beepIntervalMs,
  selectDistanceBucket,
  stepFogHysteresis,
  type DistanceBucket,
  type FogHysteresisState,
} from '@kohra/core/relevance';

export function vsafeKmh(
  visibilityM: number,
  profile: VehicleProfile,
  speedLimitKmh: number | null,
): number {
  return safeSpeedKmh(Math.max(0, visibilityM), brakingOf(profile), speedLimitKmh);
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
  readonly hdg: number | null;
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

function clusterPoints(cluster: HeldCluster['cluster']): MergePoint[] {
  return [
    {
      lat: cluster.head.lat,
      lon: cluster.head.lon,
      way: cluster.head.way,
      dir: cluster.head.dir,
      layer: cluster.head.layer,
    },
    {
      lat: cluster.tail.lat,
      lon: cluster.tail.lon,
      way: cluster.tail.way,
      dir: cluster.tail.dir,
      layer: cluster.tail.layer,
    },
  ];
}

function placePoint(place: RelayPlace): MergePoint {
  return {
    lat: place.lat,
    lon: place.lon,
    way: place.way,
    dir: place.dir,
    layer: place.layer,
  };
}

function clusterPointsForPlace(
  clusters: ReadonlyMap<ClusterId, HeldCluster>,
  place: RelayPlace,
): MergePoint[] {
  if (place.source !== 'state') return [placePoint(place)];
  for (const [, entry] of clusters) {
    if (entry.cluster.id === place.ref) return clusterPoints(entry.cluster);
  }
  return [placePoint(place)];
}

function beaconFromFast(hazard: HeldFastHazard): PlaceBeacon {
  return {
    kind: hazard.type,
    gradual: hazard.gradual,
    device: hazard.id,
    expires: hazard.expiresAtMs,
  };
}

/** Merge a fast hazard into a place, extend `hzs`, and recompute the place with `levelOf`. */
function mergeHazardIntoPlace(
  existing: RelayPlace,
  hz: Hz,
  hazard: HeldFastHazard,
  fastHazards: ReadonlyMap<Hz, HeldFastHazard>,
  nowMs: number,
): RelayPlace {
  const hzs = existing.hzs.includes(hz) ? existing.hzs : [...existing.hzs, hz];
  if (existing.isOldOffline) return { ...existing, hzs };

  const beacons: PlaceBeacon[] = [];
  for (const id of hzs) {
    const held = fastHazards.get(id);
    if (held !== undefined && !isPlaceExpired(nowMs, held.expiresAtMs)) {
      beacons.push(beaconFromFast(held));
    }
  }
  if (beacons.length === hzs.length && beacons.length > 0) {
    const place = levelOf({ beacons, queue: [] }, nowMs);
    if (place !== null) return { ...existing, hzs, lvl: place.lvl, kind: place.kind };
  }

  const incoming = levelOf({ kind: hazard.type, gradual: hazard.gradual });
  if (LEVEL_RANK[incoming] > LEVEL_RANK[existing.lvl]) {
    return { ...existing, hzs, lvl: incoming, kind: hazard.type };
  }
  return { ...existing, hzs };
}

export function mergeRelayPlaces(opts: {
  readonly clusters: ReadonlyMap<ClusterId, HeldCluster>;
  readonly fastHazards: ReadonlyMap<Hz, HeldFastHazard>;
  readonly ownHz: Hz | null;
  readonly isOnline: boolean;
  readonly offlineSinceMs: number | null;
  readonly nowMs: number;
  readonly path?: LookAheadPath | null;
  readonly index?: RoadIndex | null;
}): RelayPlace[] {
  const places: RelayPlace[] = [];

  for (const [, entry] of opts.clusters) {
    const c = entry.cluster;
    if (opts.ownHz && c.hzs.includes(opts.ownHz)) continue;
    if (c.state !== 'ACTIVE') continue;

    let lvl: AlertLevel = c.lvl;
    let kind: ClusterKind | 'OLD' = c.kind;
    let isOldOffline = false;

    if (isPlaceExpired(opts.nowMs, c.expires)) continue;
    if (!opts.isOnline && opts.offlineSinceMs !== null) {
      const refTime = Math.max(c.updated, opts.offlineSinceMs);
      const ageS = (opts.nowMs - refTime) / 1000;
      if (ageS > config.cache.dropS) continue;
      if (ageS > config.cache.oldS) {
        lvl = 'AMBER';
        kind = 'OLD';
        isOldOffline = true;
      }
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

    let lvl = levelOf({ kind: fh.type, gradual: fh.gradual });
    let kind: ClusterKind | 'OLD' = fh.type;
    let isOldOffline = false;

    if (isPlaceExpired(opts.nowMs, fh.expiresAtMs)) continue;
    if (!opts.isOnline && opts.offlineSinceMs !== null) {
      const refTime = Math.max(fh.updatedAtMs, opts.offlineSinceMs);
      const ageS = (opts.nowMs - refTime) / 1000;
      if (ageS > config.cache.dropS) continue;
      if (ageS > config.cache.oldS) {
        lvl = 'AMBER';
        kind = 'OLD';
        isOldOffline = true;
      }
    }

    const hazardPoint: MergePoint = {
      lat: fh.lat,
      lon: fh.lon,
      way: fh.way,
      dir: fh.dir,
      layer: fh.layer,
    };
    const mergedIndex = places.findIndex((p) =>
      shouldMergeIntoPlace({
        clusterHzs: p.hzs,
        hazardId: hz,
        clusterPoints: clusterPointsForPlace(opts.clusters, p),
        hazard: hazardPoint,
        path: opts.path ?? null,
        index: opts.index ?? null,
      }),
    );

    if (mergedIndex >= 0) {
      const existing = places[mergedIndex];
      if (existing) {
        places[mergedIndex] = mergeHazardIntoPlace(existing, hz, fh, opts.fastHazards, opts.nowMs);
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
  readonly alongM: number;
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
  const rows: DebugHazardRow[] = [];
  const behindDismissedRefs: EventRef[] = [];
  const relevantPlaces: EvaluatedPlace[] = [];

  for (const place of opts.places) {
    const oneway = opts.index && place.way !== null ? opts.index.oneWayOf(place.way) : null;
    const decision = evaluateRelevance({
      target: {
        lat: place.lat,
        lon: place.lon,
        way: place.way,
        dir: place.dir,
        layer: place.layer,
        cls: place.cls,
        hdg: place.hdg,
        lvl: place.lvl,
        oneway,
      },
      path: opts.path,
      index: opts.index,
      speedMs: opts.speedMs,
      profile: opts.profile,
      inTestArea: opts.inTestArea,
    });

    if (decision.alongM !== null && isDismissedBehind(decision.alongM)) {
      behindDismissedRefs.push(place.ref);
    }

    rows.push({
      id: place.ref,
      source: place.source,
      lvl: place.lvl,
      kind: place.kind,
      relevant: decision.relevant,
      reason: decision.reason,
      distM: decision.alongM === null ? null : Math.round(decision.alongM),
      expiresAtMs: place.expiresAtMs,
    });

    if (decision.relevant && decision.alongM !== null) {
      relevantPlaces.push({
        place,
        relevant: true,
        reason: 'ok',
        alongM: decision.alongM,
        warnDistM: decision.warnDistM,
      });
    }
  }

  const ranked = pickAlertCandidate(
    relevantPlaces.map((item) => ({ ...item, lvl: item.place.lvl })),
  );
  return { best: ranked, rows, behindDismissedRefs };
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
