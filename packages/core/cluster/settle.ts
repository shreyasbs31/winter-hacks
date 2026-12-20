import { config, type RoadPoint } from '../contracts';
import { kmhToMs } from '../physics';
import { levelOf, type PlaceBeacon, type PlaceQueueMember, type SeverityPlace } from '../severity';
import { applyEvent } from './apply';
import { haversineM, roadDistanceM, sameRoad } from './geo';
import { heardWithin, pointOf } from './members';
import type { Cluster, ClusterInput, Clusters, Member, PublishableCluster } from './types';

const MS_PER_S = 1000;

/** The cluster's members as `levelOf` sees them, the same input the phone builds. */
export function severityPlace(cluster: Cluster): SeverityPlace {
  const beacons: PlaceBeacon[] = [];
  const queue: PlaceQueueMember[] = [];
  for (const [device, m] of Object.entries(cluster.members)) {
    if (m.role === 'QUEUE') queue.push({ device, spd: m.spd, expires: m.expires });
    else beacons.push({ device, kind: m.kind, gradual: m.gradual, expires: m.expires });
  }
  return { beacons, queue };
}

interface Candidate {
  readonly member: Member;
  readonly point: RoadPoint;
}

/** Members with a road that pass `keep`, in key order so ties resolve the same way every time. */
function candidates(cluster: Cluster, keep: (m: Member) => boolean): Candidate[] {
  return Object.keys(cluster.members)
    .sort()
    .flatMap((key) => {
      const member = cluster.members[key];
      const point = member && keep(member) ? pointOf(member) : null;
      return member && point ? [{ member, point }] : [];
    });
}

function nearestTo(previous: RoadPoint | null, list: readonly Candidate[]): RoadPoint | null {
  let best: Candidate | undefined;
  let bestScore = Infinity;
  for (const c of list) {
    const score = previous ? roadDistanceM(previous, c.point) : -c.member.last;
    if (score < bestScore) {
      best = c;
      bestScore = score;
    }
  }
  return best?.point ?? null;
}

const isSlow = (m: Member): boolean => m.spd < kmhToMs(config.queue.speedKmh);

/**
 * Head (TD 10.3, Q9): the live beacon with the largest `s` on the cluster's way; else the live
 * beacon on another way nearest the previous head; else the live slow queue member nearest it.
 * With no previous head, the most recently heard candidate.
 */
export function headOf(cluster: Cluster, now: number): RoadPoint | null {
  const live = candidates(cluster, (m) => m.role !== 'QUEUE' && now <= m.expires);
  const road = cluster.road;
  let head: RoadPoint | null = null;
  for (const c of live) {
    if (road && sameRoad(c.point, road) && (head === null || c.point.s > head.s)) head = c.point;
  }
  if (head) return head;
  if (live.length > 0) return nearestTo(cluster.head, live);
  const queue = candidates(cluster, (m) => m.role === 'QUEUE' && now <= m.expires && isSlow(m));
  return queue.length > 0 ? nearestTo(cluster.head, queue) : cluster.head;
}

/**
 * Tail (TD 10.3, Q9): the member farthest behind the head among those below `queue.speedKmh`
 * heard within `ttl.queueMemberS`; by `s` on the head's way (never one ahead of the head), by
 * straight-line distance on other ways. With none, the head.
 */
export function tailOf(cluster: Cluster, head: RoadPoint, now: number): RoadPoint {
  let tail = head;
  let farthest = 0;
  for (const c of candidates(cluster, (m) => isSlow(m) && heardWithin(m, now))) {
    let d: number;
    if (sameRoad(c.point, head)) {
      if (c.point.s > head.s) continue;
      d = head.s - c.point.s;
    } else {
      d = haversineM(head, c.point);
    }
    if (d > farthest) {
      tail = c.point;
      farthest = d;
    }
  }
  return tail;
}

/**
 * Recomputes level, kind, head, tail and `qlen` at `now`, and ends the cluster (TD 10.4) when no
 * beacon is live and no slow queue member was heard: EXPIRED if a beacon or marker timed out
 * without resuming, otherwise CLEARED. A cleared or expired cluster is returned unchanged.
 */
export function settle(cluster: Cluster, now: number): Cluster {
  if (cluster.state !== 'ACTIVE') return cluster;
  const level = levelOf(severityPlace(cluster), now);
  if (level === null) {
    const timedOut = Object.values(cluster.members).some((m) => m.role !== 'QUEUE');
    return {
      ...cluster,
      state: timedOut ? 'EXPIRED' : 'CLEARED',
      updated: Math.max(cluster.updated, now),
    };
  }
  const head = headOf(cluster, now);
  const tail = head && tailOf(cluster, head, now);
  return {
    ...cluster,
    lvl: level.lvl,
    kind: level.kind,
    head,
    tail,
    qlen: head && tail ? roadDistanceM(head, tail) : 0,
  };
}

/**
 * Whether the cluster can be a TileState entry, a ClusterChange or a ClusterOpened (all need a
 * road and a head). False only for a crash with no matched road that nothing with a road has
 * joined yet: it stays in the store and still drives its incident, SOS state, expiry and
 * ClusterEnded, while followers have it from the fast path (TD 5, TD 9.3). Once true, it stays
 * true, so ClusterOpened goes out exactly once: when this first becomes true (Q49).
 */
export function publishable(cluster: Cluster): cluster is PublishableCluster {
  return (
    cluster.road !== null &&
    cluster.head !== null &&
    cluster.tail !== null &&
    cluster.lvl !== null &&
    cluster.kind !== null
  );
}

/** Cleared and expired clusters stay in TileState `cleared` for `clear.listedS` (TD 10.4). */
export function listedAsCleared(cluster: Cluster, now: number): boolean {
  return cluster.state !== 'ACTIVE' && now - cluster.updated <= config.clear.listedS * MS_PER_S;
}

/**
 * Drops a queue device's events that come before its own leaving QUEUE_POS in the same batch.
 * A removed queue member leaves no trace, so otherwise a replay could place them again, behind
 * a head that has moved since (TD 21 invariant 6). The end state is the same: not a member.
 */
function withoutLeftQueue(inputs: readonly ClusterInput[]): ClusterInput[] {
  const leftT = new Map<string, number>();
  for (const e of inputs) {
    if (e.type === 'QUEUE_POS' && e.spd >= kmhToMs(config.queue.speedKmh)) {
      leftT.set(e.did, Math.max(leftT.get(e.did) ?? -Infinity, e.t));
    }
  }
  return inputs.filter(
    (e) =>
      (e.type !== 'QUEUE_JOIN' && e.type !== 'QUEUE_POS') || e.t >= (leftT.get(e.did) ?? -Infinity),
  );
}

/**
 * One batch of one home tile (TD 10.1): every input in order, then `settle` at `now` for each
 * cluster that changed. Inputs that changed nothing (a queue event naming a hazard whose own
 * event comes later in the batch, a queue event behind a head that only moves at settle, a
 * heartbeat ahead of its STOPPED) are applied again after each settle, until a round applies
 * none of them. Each round shrinks the list, so the loop ends, and the result is a fixed point:
 * replaying the same batch changes nothing, whatever the order inside it (TD 21 invariant 6).
 */
export function applyBatch(
  clusters: Clusters,
  inputs: readonly ClusterInput[],
  now: number,
): Clusters {
  let state = clusters;
  let pending = withoutLeftQueue(inputs);
  for (;;) {
    let applied = state;
    const missed: ClusterInput[] = [];
    for (const input of pending) {
      const next = applyEvent(applied, input);
      if (next === applied) missed.push(input);
      applied = next;
    }
    const settled: Record<string, Cluster> = {};
    for (const [id, c] of Object.entries(applied)) {
      // TD 10.4 / Q34: the next tile event also expires an untouched cluster whose `expires` passed.
      const expired = c.state === 'ACTIVE' && c.expires < now;
      settled[id] = c === state[id] && !expired ? c : settle(c, now);
    }
    state = settled;
    if (missed.length === 0 || missed.length === pending.length) return state;
    pending = missed;
  }
}
