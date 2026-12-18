import { settle, type Cluster, type Clusters } from '@kohra/core/cluster';
import type { DomainPutEventsEntry } from '@kohra/core/contracts';
import { canon } from '@kohra/hazard/canon';
import { publishDelayMs } from '@kohra/hazard/clock';
import { domainChanges, domainEntries } from '@kohra/hazard/domain';
import { clusterChange, retainedState, snapshotKey, tileSnapshot } from '@kohra/hazard/tile';
import type { PlannedPublish, StoredCluster, TileMeta, TileStore } from '@kohra/hazard/types';

export interface TileFold {
  readonly home: string;
  readonly clusterPuts: readonly { readonly stored: StoredCluster; readonly oldVer: number }[];
  readonly delayMs: number;
  readonly state: PlannedPublish | null;
  readonly changes: readonly PlannedPublish[];
  readonly domain: readonly DomainPutEventsEntry[];
  readonly meta: { readonly next: TileMeta; readonly previous: TileMeta } | null;
  readonly after: readonly Cluster[];
}

function toMap(stored: readonly StoredCluster[]): Clusters {
  const clusters: Record<string, Cluster> = {};
  for (const item of stored) clusters[item.cluster.id] = item.cluster;
  return clusters;
}

function sentMap(stored: readonly StoredCluster[]): Record<string, readonly string[]> {
  const sent: Record<string, readonly string[]> = {};
  for (const item of stored) sent[item.cluster.id] = item.sent;
  return sent;
}

/**
 * One home tile at one clock reading (TD 10.7). The index only names candidates. `settle` decides.
 * A cluster `settle` leaves unchanged is not written and does not emit ClusterEnded.
 */
export function foldTile(args: {
  readonly home: string;
  readonly store: TileStore;
  readonly dueIds: ReadonlySet<string>;
  readonly now: number;
  readonly stage: string;
}): TileFold {
  const before = toMap(args.store.clusters);
  const after: Record<string, Cluster> = {};
  for (const item of args.store.clusters) {
    const cluster = item.cluster;
    const selected =
      cluster.state === 'ACTIVE' && (cluster.expires < args.now || args.dueIds.has(cluster.id));
    after[cluster.id] = selected ? settle(cluster, args.now) : cluster;
  }

  const domain = domainChanges({
    home: args.home,
    now: args.now,
    before,
    after,
    applied: [],
    sentById: sentMap(args.store.clusters),
  });
  if (domain.notices.some((notice) => notice.name !== 'ClusterEnded')) {
    throw new Error('sweeper domain event is not ClusterEnded');
  }

  const clusterPuts: { stored: StoredCluster; oldVer: number }[] = [];
  for (const id of Object.keys(after).sort()) {
    const cluster = after[id];
    const previous = args.store.clusters.find((item) => item.cluster.id === id);
    if (cluster === undefined || previous === undefined) continue;
    const sent = domain.sentById[id] ?? [];
    const sameCluster = canon(previous.cluster) === canon(cluster);
    const sameSent = canon([...previous.sent].sort()) === canon([...sent].sort());
    if (sameCluster && sameSent) continue;
    clusterPuts.push({
      stored: { ver: previous.ver + 1, sent: [...sent].sort(), cluster },
      oldVer: previous.ver,
    });
  }

  const snapshot = tileSnapshot(after, args.now);
  const key = snapshotKey(snapshot);
  const publish =
    key !== args.store.meta.published &&
    (args.store.meta.published !== null ||
      snapshot.clusters.length > 0 ||
      snapshot.cleared.length > 0);
  const nextSeq = args.store.meta.seq + 1;
  const state = publish ? retainedState(args.stage, args.home, nextSeq, args.now, snapshot) : null;
  const changes = clusterPuts.flatMap((put) => {
    const message = clusterChange(args.stage, args.home, put.stored.cluster);
    return message === null ? [] : [message];
  });
  const delayMs = publish ? publishDelayMs(args.store.meta.lastPublishedAt, args.now) : 0;
  const meta = publish
    ? {
        previous: args.store.meta,
        next: {
          seq: nextSeq,
          lastPublishedAt: args.now + delayMs,
          stored: true,
          published: key,
        },
      }
    : null;

  return {
    home: args.home,
    clusterPuts,
    delayMs,
    state,
    changes,
    domain: domainEntries(args.stage, domain.notices),
    meta,
    after: Object.values(after),
  };
}
