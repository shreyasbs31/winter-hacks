import { config, type RoadPoint } from '../contracts';
import type { BeaconKind } from '../severity';
import type { Cluster, Clusters, Member } from './types';

const MS_PER_S = 1000;

/** A beacon's or marker's own expiry (TD 10.3). `until` applies to TEAM only. */
export function beaconExpiry(kind: BeaconKind, last: number, until: number | null): number {
  switch (kind) {
    case 'HARD_BRAKE':
      return last + config.ttl.amberS * MS_PER_S;
    case 'STOPPED':
      return last + config.ttl.redS * MS_PER_S;
    case 'CRASH':
      return last + config.ttl.crashS * MS_PER_S;
    case 'TEAM':
      return until ?? last + config.ttl.teamDefaultMin * 60 * MS_PER_S;
  }
}

/** A queue member's own expiry (TD 10.3). */
export function queueExpiry(last: number): number {
  return last + config.ttl.queueMemberS * MS_PER_S;
}

/** Heard within `ttl.queueMemberS` (TD 10.3 tail, TD 10.4). */
export function heardWithin(member: Member, now: number): boolean {
  return now - member.last <= config.ttl.queueMemberS * MS_PER_S;
}

/** Hazard and marker ids held now, sorted: FR-QUE-02 "member hazard IDs" for the TileState. */
export function memberHzs(cluster: Cluster): string[] {
  return Object.values(cluster.members)
    .flatMap((m) => (m.hz === null ? [] : [m.hz]))
    .sort();
}

export function pointOf(member: Member): RoadPoint | null {
  return member.road && { lat: member.lat, lon: member.lon, ...member.road };
}

export function isActive(cluster: Cluster | undefined): cluster is Cluster {
  return cluster?.state === 'ACTIVE';
}

/** Every cluster in id order, so ties resolve the same way every time. */
export function sortedClusters(clusters: Clusters): Cluster[] {
  return Object.values(clusters).sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

export function activeClusters(clusters: Clusters): Cluster[] {
  return sortedClusters(clusters).filter(isActive);
}

export function withCluster(clusters: Clusters, cluster: Cluster): Clusters {
  return { ...clusters, [cluster.id]: cluster };
}

export function without(
  members: Readonly<Record<string, Member>>,
  key: string,
): Record<string, Member> {
  return Object.fromEntries(Object.entries(members).filter(([k]) => k !== key));
}

/** New member map plus the fields that follow from it without a clock. */
export function touch(
  cluster: Cluster,
  members: Readonly<Record<string, Member>>,
  t: number,
  fog: boolean,
): Cluster {
  const updated = Math.max(cluster.updated, t);
  const all = Object.values(members);
  const joined = all.flatMap((m) => (m.hz === null ? [] : [m.hz]));
  const hzs = [...new Set([...cluster.hzs, ...joined])].sort();
  return {
    ...cluster,
    members,
    hzs,
    expires: all.length === 0 ? updated : Math.max(...all.map((m) => m.expires)),
    updated,
    fog: cluster.fog || fog,
  };
}
