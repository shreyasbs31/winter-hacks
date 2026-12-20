import { ClusterChange, TileCluster, TileState, topics } from '@kohra/core/contracts';
import {
  listedAsCleared,
  memberHzs,
  publishable,
  type Cluster,
  type Clusters,
} from '@kohra/core/cluster';
import { snapshotHash } from './canon';
import type { PlannedPublish } from './types';

export interface TileSnapshot {
  readonly clusters: readonly TileCluster[];
  readonly cleared: readonly string[];
}

function parse<T>(name: string, parsed: { success: true; data: T } | { success: false }): T {
  if (!parsed.success) throw new Error(`${name} failed schema`);
  return parsed.data;
}

/** Active places a follower should draw, plus ids cleared within `clear.listedS` (FR-QUE-02, Q49). */
export function tileSnapshot(clusters: Clusters, now: number): TileSnapshot {
  const active = Object.values(clusters)
    .filter(
      (cluster) => cluster.state === 'ACTIVE' && cluster.expires >= now && publishable(cluster),
    )
    .sort((a, b) => (a.id < b.id ? -1 : 1))
    .map((cluster) => tileCluster(cluster));
  const cleared = Object.values(clusters)
    .filter((cluster) => listedAsCleared(cluster, now))
    .map((cluster) => cluster.id)
    .sort();
  return { clusters: active, cleared };
}

function tileCluster(cluster: Cluster): TileCluster {
  if (!publishable(cluster)) throw new Error(`cluster ${cluster.id} is not publishable`);
  const parsed = TileCluster.safeParse({
    id: cluster.id,
    lvl: cluster.lvl,
    kind: cluster.kind,
    state: cluster.state,
    road: {
      way: cluster.road.way,
      dir: cluster.road.dir,
      layer: cluster.road.layer,
      cls: cluster.road.cls,
    },
    head: cluster.head,
    tail: cluster.tail,
    qlen: cluster.qlen,
    members: Object.keys(cluster.members).length,
    warned: cluster.warnedBy.length,
    hzs: memberHzs(cluster),
    since: cluster.since,
    updated: cluster.updated,
    expires: cluster.expires,
  });
  return parse('tile cluster', parsed);
}

export function snapshotKey(snapshot: TileSnapshot): string {
  return snapshotHash({ clusters: snapshot.clusters, cleared: snapshot.cleared });
}

/** Retained TileState. Phones ignore a `seq` that is not newer than the last one they applied. */
export function retainedState(
  stage: string,
  home: string,
  seq: number,
  now: number,
  snapshot: TileSnapshot,
): PlannedPublish {
  const body = parse(
    'TileState',
    TileState.safeParse({
      v: 1,
      gh5: home,
      seq,
      ts: now,
      clusters: snapshot.clusters,
      cleared: snapshot.cleared,
    }),
  );
  return {
    topic: topics.state(stage, home),
    payload: JSON.stringify(body),
    retain: true,
    qos: 1,
  };
}

/** One changed place for the console (TD 5). Only a publishable cluster (Q49). */
export function clusterChange(
  stage: string,
  home: string,
  cluster: Cluster,
): PlannedPublish | null {
  if (!publishable(cluster)) return null;
  const body = parse(
    'ClusterChange',
    ClusterChange.safeParse({ ...tileCluster(cluster), gh5: home }),
  );
  return {
    topic: topics.opsClusters(stage),
    payload: JSON.stringify(body),
    retain: false,
    qos: 0,
  };
}
