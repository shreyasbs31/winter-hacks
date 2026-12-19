import { config, type EventRoad, type ResponderEvent, type RoadPoint } from '../contracts';
import { kmhToMs } from '../physics';
import {
  activeClusters,
  beaconExpiry,
  isActive,
  pointOf,
  queueExpiry,
  sortedClusters,
  touch,
  withCluster,
  without,
} from './members';
import type {
  BeaconMember,
  Cluster,
  ClusterAck,
  ClusterInput,
  ClusterRoad,
  Clusters,
  MemberRoad,
  QueueMember,
  StreamEvent,
  TeamMember,
} from './types';

type BeaconEvent = Extract<StreamEvent, { type: 'HARD_BRAKE' | 'STOPPED' | 'CRASH' }>;
type QueueEvent = Extract<StreamEvent, { type: 'QUEUE_JOIN' | 'QUEUE_POS' }>;
type OwnBeaconEvent = Extract<
  StreamEvent,
  { type: 'HEARTBEAT' | 'RESUMED' | 'SOS_OK' | 'SOS_HELP' }
>;

/**
 * Applies one event to the clusters of its home tile (TD 10.2). Pure and idempotent: applying
 * the same event twice equals applying it once, and a beacon event whose `seq` is not higher
 * than the stored one changes nothing. Events that find no cluster leave `clusters` as it was.
 * Levels, head, tail and lifecycle follow in `settle`.
 */
export function applyEvent(clusters: Clusters, input: ClusterInput): Clusters {
  switch (input.type) {
    case 'HARD_BRAKE':
    case 'STOPPED':
    case 'CRASH':
      return applyBeacon(clusters, input);
    case 'HEARTBEAT':
    case 'RESUMED':
    case 'SOS_OK':
    case 'SOS_HELP':
      return applyOwnBeacon(clusters, input);
    case 'QUEUE_JOIN':
    case 'QUEUE_POS':
      return applyQueue(clusters, input);
    case 'TEAM_ON':
      return applyTeamOn(clusters, input);
    case 'TEAM_OFF':
      return applyTeamOff(clusters, input);
    case 'ACK':
      return applyAck(clusters, input);
  }
}

const memberRoad = (road: EventRoad): MemberRoad => ({
  way: road.way,
  dir: road.dir,
  layer: road.layer,
  s: road.s,
});

const clusterRoad = (road: EventRoad): ClusterRoad => ({
  way: road.way,
  dir: road.dir,
  layer: road.layer,
  cls: road.cls,
  name: road.name,
});

/**
 * A cluster opened by a crash with no matched road (TD 5 allows `road` null) takes the road of
 * the first event that brings one (a beacon naming it by `ref`, a vehicle queuing behind it, or
 * the crash resent with a matched road), so it gets a head and can be published (Q49).
 */
function withRoad(cluster: Cluster, road: EventRoad | null): Cluster {
  return cluster.road === null && road !== null ? { ...cluster, road: clusterRoad(road) } : cluster;
}

function openCluster(
  id: string,
  t: number,
  road: EventRoad | null,
  head: RoadPoint | null,
): Cluster {
  return {
    id,
    state: 'ACTIVE',
    road: road && clusterRoad(road),
    members: {},
    hzs: [],
    warnedBy: [],
    fog: false,
    since: t,
    updated: t,
    expires: t,
    lvl: null,
    kind: null,
    head,
    tail: head,
    qlen: 0,
  };
}

/** The active cluster whose head or tail scores lowest; `score` returns null to reject a point. */
function nearest(clusters: Clusters, score: (p: RoadPoint) => number | null): Cluster | undefined {
  let best: Cluster | undefined;
  let bestScore = Infinity;
  for (const c of activeClusters(clusters)) {
    for (const p of [c.head, c.tail]) {
      const d = p && score(p);
      if (d !== null && d < bestScore) {
        best = c;
        bestScore = d;
      }
    }
  }
  return best;
}

/** Same way, direction and layer, head or tail within `rel.placeMergeM` of `s` (TD 10.2). */
const withinPlace =
  (road: EventRoad) =>
  (p: RoadPoint): number | null => {
    const d = Math.abs(p.s - road.s);
    return p.way === road.way &&
      p.dir === road.dir &&
      p.layer === road.layer &&
      d <= config.rel.placeMergeM
      ? d
      : null;
  };

/** Same way and direction, ahead of `s` by at most `hazard.queueClusterSearchM` (TD 10.2). */
const aheadOf =
  (road: EventRoad) =>
  (p: RoadPoint): number | null => {
    const d = p.s - road.s;
    return p.way === road.way &&
      p.dir === road.dir &&
      d >= 0 &&
      d <= config.hazard.queueClusterSearchM
      ? d
      : null;
  };

/** A cluster id, or a hazard or marker id listed in a cluster's `hzs` (TD 10.2). */
function byRef(clusters: Clusters, ref: string): Cluster | undefined {
  const named = clusters[ref];
  if (isActive(named)) return named;
  return activeClusters(clusters).find((c) => c.hzs.includes(ref));
}

/**
 * The cluster already holding this hazard or marker, so a resend never splits it. A hazard
 * has ended when its cluster has ended, or when a cluster lists it in `hzs` but no longer holds
 * it; its later events are dropped, never merged elsewhere, so a replay cannot add it back.
 */
function holding(clusters: Clusters, key: string, hz: string): Cluster | 'ENDED' | undefined {
  const own = clusters[`C-${hz}`];
  if (own !== undefined && !isActive(own)) return 'ENDED';
  for (const c of sortedClusters(clusters)) {
    if (!c.hzs.includes(hz)) continue;
    return isActive(c) && c.members[key]?.hz === hz ? c : 'ENDED';
  }
  return undefined;
}

function applyBeacon(clusters: Clusters, e: BeaconEvent): Clusters {
  const held = holding(clusters, e.did, e.hz);
  if (held === 'ENDED') return clusters;
  const ownId = `C-${e.hz}`;
  const own = clusters[ownId];
  const target =
    held ??
    (e.ref === null ? undefined : byRef(clusters, e.ref)) ??
    (e.road === null ? undefined : nearest(clusters, withinPlace(e.road))) ??
    own;
  const stored = target?.members[e.did];
  if (stored?.role === 'BEACON') {
    const newer = stored.hz === e.hz ? e.seq > stored.seq : e.t > stored.last;
    if (!newer) return clusters;
  }
  const member: BeaconMember = {
    role: 'BEACON',
    hz: e.hz,
    seq: e.seq,
    kind: e.type,
    gradual: e.flags.gradual,
    road: e.road && memberRoad(e.road),
    lat: e.pos.lat,
    lon: e.pos.lon,
    spd: e.spd,
    last: e.t,
    expires: beaconExpiry(e.type, e.t, null),
    sos: stored?.role === 'BEACON' && stored.hz === e.hz ? stored.sos : 'NONE',
  };
  const cluster = withRoad(target ?? openCluster(ownId, e.t, e.road, pointOf(member)), e.road);
  return withCluster(
    clusters,
    touch(cluster, { ...cluster.members, [e.did]: member }, e.t, e.flags.fog),
  );
}

/** HEARTBEAT, RESUMED, SOS_OK and SOS_HELP act only on the device's beacon for that hazard. */
function applyOwnBeacon(clusters: Clusters, e: OwnBeaconEvent): Clusters {
  let out = clusters;
  for (const c of activeClusters(clusters)) {
    const m = c.members[e.did];
    if (m?.role !== 'BEACON' || m.hz !== e.hz || e.seq <= m.seq) continue;
    switch (e.type) {
      case 'HEARTBEAT': {
        const refreshed: BeaconMember = {
          ...m,
          seq: e.seq,
          last: e.t,
          expires: beaconExpiry(m.kind, e.t, null),
        };
        out = withCluster(out, touch(c, { ...c.members, [e.did]: refreshed }, e.t, e.flags.fog));
        break;
      }
      case 'RESUMED':
        out = withCluster(out, touch(c, without(c.members, e.did), e.t, e.flags.fog));
        break;
      case 'SOS_OK':
      case 'SOS_HELP': {
        if (m.kind !== 'CRASH') break;
        const sos = e.type === 'SOS_OK' ? 'OK' : 'HELP';
        out = withCluster(out, {
          ...c,
          members: { ...c.members, [e.did]: { ...m, seq: e.seq, sos } },
        });
        break;
      }
    }
  }
  return out;
}

/**
 * A queue event already held, by an active or an ended cluster, is a resend (TD 10.2). A device
 * queues in at most one active cluster: a newer event moves it, and a QUEUE_POS at
 * `queue.speedKmh` or more removes it wherever it is held. When neither `ref` nor position finds
 * a cluster, the update stays with the cluster already holding the device.
 */
function applyQueue(clusters: Clusters, e: QueueEvent): Clusters {
  const seen = sortedClusters(clusters).some((c) => {
    const m = c.members[e.did];
    return m?.role === 'QUEUE' && m.last >= e.t;
  });
  if (seen) return clusters;
  const held = activeClusters(clusters).filter((c) => c.members[e.did]?.role === 'QUEUE');
  const leave = (from: Clusters, except: string | null, fog: boolean): Clusters =>
    held
      .filter((c) => c.id !== except)
      .reduce((out, c) => withCluster(out, touch(c, without(c.members, e.did), e.t, fog)), from);
  if (e.type === 'QUEUE_POS' && e.spd >= kmhToMs(config.queue.speedKmh)) {
    return leave(clusters, null, e.flags.fog);
  }
  const target = byRef(clusters, e.ref) ?? nearest(clusters, aheadOf(e.road)) ?? held[0];
  if (target === undefined) return clusters;
  const stored = target.members[e.did];
  if (stored !== undefined && stored.role !== 'QUEUE') return clusters;
  const member: QueueMember = {
    role: 'QUEUE',
    hz: null,
    seq: null,
    kind: null,
    gradual: false,
    road: memberRoad(e.road),
    lat: e.pos.lat,
    lon: e.pos.lon,
    spd: e.spd,
    last: e.t,
    expires: queueExpiry(e.t),
    sos: 'NONE',
  };
  return withCluster(
    leave(clusters, target.id, false),
    touch(withRoad(target, e.road), { ...target.members, [e.did]: member }, e.t, e.flags.fog),
  );
}

function applyTeamOn(clusters: Clusters, r: ResponderEvent): Clusters {
  const held = holding(clusters, r.id, r.id);
  if (held === 'ENDED') return clusters;
  const ownId = `C-${r.id}`;
  const own = clusters[ownId];
  const target = held ?? nearest(clusters, withinPlace(r.road)) ?? own;
  const stored = target?.members[r.id];
  if (stored !== undefined && r.t <= stored.last) return clusters;
  const member: TeamMember = {
    role: 'TEAM',
    hz: r.id,
    seq: null,
    kind: 'TEAM',
    gradual: false,
    road: memberRoad(r.road),
    lat: r.pos.lat,
    lon: r.pos.lon,
    spd: 0,
    last: r.t,
    expires: beaconExpiry('TEAM', r.t, r.until),
    sos: 'NONE',
  };
  const cluster = withRoad(target ?? openCluster(ownId, r.t, r.road, pointOf(member)), r.road);
  return withCluster(clusters, touch(cluster, { ...cluster.members, [r.id]: member }, r.t, false));
}

function applyTeamOff(clusters: Clusters, r: ResponderEvent): Clusters {
  let out = clusters;
  for (const c of activeClusters(clusters)) {
    const m = c.members[r.id];
    if (m?.role !== 'TEAM' || r.t < m.last) continue;
    out = withCluster(out, touch(c, without(c.members, r.id), r.t, false));
  }
  return out;
}

/** Count only, capped at `hazard.warnedByCap`; the id arrives already hashed (Q19). */
function applyAck(clusters: Clusters, a: ClusterAck): Clusters {
  const target = byRef(clusters, a.ref);
  if (
    target === undefined ||
    target.warnedBy.includes(a.warnedId) ||
    target.warnedBy.length >= config.hazard.warnedByCap
  ) {
    return clusters;
  }
  return withCluster(clusters, { ...target, warnedBy: [...target.warnedBy, a.warnedId].sort() });
}
