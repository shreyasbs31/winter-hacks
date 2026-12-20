import {
  config,
  type AlertLevel,
  type ClusterId,
  type ClusterKind,
  type Hz,
  type LatLon,
  type VehicleProfile,
} from '@kohra/core/contracts';
import { traceBack, type RoadAnchor, type TraceWays } from '@kohra/core/match';
import { brakingOf, stoppingDistanceM } from '@kohra/core/physics';
import type { HeldCluster, HeldFastHazard, RelayPlace } from './local-relay';

export {
  traceBack,
  traceWaysOf,
  type RoadAnchor,
  type TraceWay,
  type TraceWays,
} from '@kohra/core/match';

export interface MapHazard {
  readonly ref: string;
  readonly lvl: AlertLevel;
  readonly kind: ClusterKind | 'OLD';
  readonly lat: number;
  readonly lon: number;
}

export interface MapLine {
  readonly ref: string;
  readonly lvl: AlertLevel;
  readonly lengthM: number;
  readonly coords: readonly LatLon[];
}

export interface MapMe {
  readonly lat: number;
  readonly lon: number;
  readonly headingDeg: number | null;
}

/** Everything the map view draws (TD 12.8); built on demand, never published (FR-MAP-07). */
export interface MapScene {
  readonly me: MapMe | null;
  readonly hazards: readonly MapHazard[];
  readonly queues: readonly MapLine[];
  readonly zones: readonly MapLine[];
}

/** FR-MAP-05: stopping distance at the driver's speed, at least `map.brakeZoneMinM`. */
export function brakeZoneM(speedMs: number, profile: VehicleProfile): number {
  const stopM = stoppingDistanceM(Math.max(0, speedMs), brakingOf(profile));
  return Math.max(stopM, config.map.brakeZoneMinM);
}

export function buildMapScene(input: {
  readonly places: readonly RelayPlace[];
  readonly clusters: ReadonlyMap<ClusterId, HeldCluster>;
  readonly fastHazards: ReadonlyMap<Hz, HeldFastHazard>;
  readonly ways: TraceWays;
  readonly speedMs: number;
  readonly profile: VehicleProfile;
  readonly me: MapMe | null;
}): MapScene {
  const hazards: MapHazard[] = [];
  const queues: MapLine[] = [];
  const zones: MapLine[] = [];
  const zoneM = brakeZoneM(input.speedMs, input.profile);

  for (const place of input.places) {
    const cluster = place.source === 'state' ? input.clusters.get(place.ref)?.cluster : undefined;
    const fast = place.source === 'fast' ? input.fastHazards.get(place.ref) : undefined;
    const spot = cluster ? cluster.head : { lat: place.lat, lon: place.lon };
    hazards.push({
      ref: place.ref,
      lvl: place.lvl,
      kind: place.kind,
      lat: spot.lat,
      lon: spot.lon,
    });

    if (cluster && cluster.qlen > 0) {
      const traced = traceBack(input.ways, cluster.head, cluster.qlen);
      queues.push({
        ref: place.ref,
        lvl: place.lvl,
        lengthM: cluster.qlen,
        coords: traced.length >= 2 ? traced : [cluster.head, cluster.tail],
      });
    }

    const tail = cluster ? cluster.tail : fast ? anchorOf(fast) : null;
    if (tail) {
      const coords = traceBack(input.ways, tail, zoneM);
      if (coords.length >= 2)
        zones.push({ ref: place.ref, lvl: place.lvl, lengthM: zoneM, coords });
    }
  }
  return { me: input.me, hazards, queues, zones };
}

function anchorOf(fast: HeldFastHazard): RoadAnchor | null {
  if (fast.way === null || fast.dir === null || fast.s === null) return null;
  return { way: fast.way, dir: fast.dir, s: fast.s };
}
