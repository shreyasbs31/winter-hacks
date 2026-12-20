import { config } from '@kohra/core/contracts';
import { applyBatch, type Cluster, type ClusterInput, type Clusters } from '@kohra/core/cluster';
import { canon } from './canon';
import { publishDelayMs } from './clock';
import { domainChanges, domainEntries } from './domain';
import { hashWarnedId } from './hash';
import { clusterChange, retainedState, snapshotKey, tileSnapshot } from './tile';
import {
  emptyTile,
  stsOf,
  tOf,
  type Accepted,
  type DecodedRecord,
  type DeviceState,
  type MetricPoint,
  type PlannedPublish,
  type RecentHz,
  type StoredCluster,
  type TileMeta,
  type TileStore,
} from './types';

export interface TilePlan {
  readonly home: string;
  readonly clusterPuts: readonly { readonly stored: StoredCluster; readonly oldVer: number }[];
  readonly devicePuts: readonly { readonly did: string; readonly state: DeviceState }[];
  readonly delayMs: number;
  readonly state: PlannedPublish | null;
  readonly changes: readonly PlannedPublish[];
  readonly domain: ReturnType<typeof domainEntries>;
  readonly meta: { readonly next: TileMeta; readonly previous: TileMeta } | null;
  readonly metrics: readonly MetricPoint[];
}

export interface BatchPlan {
  readonly tiles: readonly TilePlan[];
  readonly unscoped: readonly MetricPoint[];
}

export function homesOf(records: readonly DecodedRecord[]): string[] {
  return [
    ...new Set(records.flatMap((record) => (record.home === null ? [] : [record.home]))),
  ].sort();
}

/** Device ids that might start a hazard, so the rate-limit row can be loaded (TD 10.1, FR-TRU-02). */
export function hazardStarterDids(records: readonly DecodedRecord[]): string[] {
  const ids = new Set<string>();
  for (const record of records) {
    const accepted = record.accepted;
    if (
      accepted?.kind === 'phone' &&
      (accepted.event.type === 'HARD_BRAKE' ||
        accepted.event.type === 'STOPPED' ||
        accepted.event.type === 'CRASH')
    ) {
      ids.add(accepted.event.did);
    }
  }
  return [...ids].sort();
}

function repeatKey(accepted: Accepted): string {
  if (accepted.kind === 'phone') {
    const event = accepted.event;
    return `${event.did}|${String(event.hz)}|${String(event.seq)}|${event.type}|${event.t}`;
  }
  if (accepted.kind === 'ack')
    return `${accepted.ack.did}|${accepted.ack.ref}|ACK|${accepted.ack.et}`;
  return `${accepted.event.id}|${accepted.event.type}|${accepted.event.t}`;
}

function starterHz(accepted: Accepted): string | null {
  if (accepted.kind !== 'phone') return null;
  const event = accepted.event;
  if (event.type !== 'HARD_BRAKE' && event.type !== 'STOPPED' && event.type !== 'CRASH')
    return null;
  return event.hz;
}

function prune(recent: readonly RecentHz[], now: number): RecentHz[] {
  const windowMs = config.rate.windowS * 1000;
  return recent.filter((item) => now - item.t <= windowMs);
}

function toInput(accepted: Accepted, salt: string): ClusterInput {
  if (accepted.kind === 'phone') return accepted.event;
  if (accepted.kind === 'team') return accepted.event;
  return { type: 'ACK', ref: accepted.ack.ref, warnedId: hashWarnedId(salt, accepted.ack.did) };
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

function verMap(stored: readonly StoredCluster[]): Record<string, number> {
  const vers: Record<string, number> = {};
  for (const item of stored) vers[item.cluster.id] = item.ver;
  return vers;
}

function countBy(items: readonly string[]): MetricPoint[] {
  const counts = new Map<string, number>();
  for (const item of items) counts.set(item, (counts.get(item) ?? 0) + 1);
  return [...counts.entries()].map(([type, value]) => ({
    name: 'EventsIn' as const,
    value,
    dimensions: { type },
  }));
}

function ackMetrics(applied: readonly Accepted[]): MetricPoint[] {
  const points: MetricPoint[] = [];
  for (const accepted of applied) {
    if (accepted.kind !== 'ack') continue;
    const ack = accepted.ack;
    const fresh = ack.play - ack.rx <= config.hazard.latencySampleMaxReceiptMs;
    if (ack.src === 'fast' && fresh && ack.play >= ack.et) {
      points.push({
        name: 'AlertLatencyMs',
        value: ack.play - ack.et,
        dimensions: { lvl: ack.lvl },
      });
    }
    if (ack.spd > 0) {
      points.push({
        name: 'LeadTimeS',
        value: ack.dist / ack.spd,
        dimensions: { lvl: ack.lvl, src: ack.src },
      });
    }
  }
  return points;
}

function bump(name: MetricPoint['name'], value: number): MetricPoint[] {
  return value > 0 ? [{ name, value }] : [];
}

/**
 * Fold one home tile (TD 10.1). Events are ordered by server time. Replaying the same inputs
 * against the resulting rows changes nothing: writes, publishes and domain events stay empty.
 */
export function planTile(args: {
  readonly home: string;
  readonly records: readonly DecodedRecord[];
  readonly store: TileStore;
  readonly devices: Readonly<Record<string, DeviceState>>;
  readonly now: number;
  readonly stage: string;
  readonly hashSalt: string;
}): TilePlan {
  const accepted = args.records.flatMap((record) =>
    record.accepted === null ? [] : [record.accepted],
  );
  const ordered = accepted
    .map((item, index) => ({ item, index }))
    .sort((a, b) => stsOf(a.item) - stsOf(b.item) || a.index - b.index);

  const before = toMap(args.store.clusters);
  const known = new Set(Object.values(before).flatMap((cluster) => cluster.hzs));
  const seen = new Set<string>();
  const applied: Accepted[] = [];
  const devicePuts = new Map<string, DeviceState>();
  let rateLimited = 0;

  for (const { item } of ordered) {
    if (seen.has(repeatKey(item))) continue;
    seen.add(repeatKey(item));
    const hz = starterHz(item);
    if (hz !== null && item.kind === 'phone') {
      const did = item.event.did;
      const current = devicePuts.get(did) ?? args.devices[did] ?? { recentHz: [], ver: 0 };
      const fresh = prune(current.recentHz, args.now);
      const already = known.has(hz) || fresh.some((recent) => recent.hz === hz);
      if (!already && fresh.length >= config.rate.maxHazards) {
        rateLimited += 1;
        continue;
      }
      const next = already ? fresh : [...fresh, { hz, t: tOf(item) }];
      if (!already) known.add(hz);
      if (canon(next) !== canon(current.recentHz)) {
        devicePuts.set(did, { recentHz: next, ver: current.ver + 1 });
      }
    }
    applied.push(item);
  }

  const inputs = applied.map((item) => toInput(item, args.hashSalt));
  const after = inputs.length === 0 ? before : applyBatch(before, inputs, args.now);
  const domain =
    inputs.length === 0
      ? { notices: [], sentById: sentMap(args.store.clusters) }
      : domainChanges({
          home: args.home,
          now: args.now,
          before,
          after,
          applied,
          sentById: sentMap(args.store.clusters),
        });

  const previousVer = verMap(args.store.clusters);
  const clusterPuts: { stored: StoredCluster; oldVer: number }[] = [];
  for (const id of Object.keys(after).sort()) {
    const cluster = after[id];
    if (cluster === undefined) continue;
    const sent = domain.sentById[id] ?? [];
    const previous = args.store.clusters.find((item) => item.cluster.id === id);
    const same =
      previous !== undefined &&
      canon(previous.cluster) === canon(cluster) &&
      canon(previous.sent) === canon(sent);
    if (same) continue;
    const oldVer = previousVer[id] ?? 0;
    clusterPuts.push({ stored: { ver: oldVer + 1, sent, cluster }, oldVer });
  }

  const afterSnapshot = tileSnapshot(after, args.now);
  const afterKey = snapshotKey(afterSnapshot);
  const publish =
    afterKey !== args.store.meta.published &&
    (args.store.meta.published !== null ||
      afterSnapshot.clusters.length > 0 ||
      afterSnapshot.cleared.length > 0);
  const nextSeq = args.store.meta.seq + 1;
  const state = publish
    ? retainedState(args.stage, args.home, nextSeq, args.now, afterSnapshot)
    : null;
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
          published: afterKey,
        },
      }
    : null;

  const earliest = applied.reduce<number | null>(
    (min, item) => (min === null || stsOf(item) < min ? stsOf(item) : min),
    null,
  );
  const lag =
    publish && earliest !== null
      ? [{ name: 'StatePublishLagMs' as const, value: Math.max(0, args.now + delayMs - earliest) }]
      : [];

  const invalid = args.records.filter((record) => record.drop === 'invalid').length;
  const late = args.records.filter((record) => record.drop === 'late').length;
  const types = applied.map((item) =>
    item.kind === 'phone' ? item.event.type : item.kind === 'ack' ? 'ACK' : item.event.type,
  );

  return {
    home: args.home,
    clusterPuts,
    devicePuts: [...devicePuts.entries()]
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([did, state]) => ({ did, state })),
    delayMs,
    state,
    changes,
    domain: domainEntries(args.stage, domain.notices),
    meta,
    metrics: [
      ...bump('InvalidEvent', invalid),
      ...bump('LateEventDropped', late),
      ...bump('RateLimited', rateLimited),
      ...countBy(types),
      ...ackMetrics(applied),
      ...lag,
    ],
  };
}

/** Every home tile in the batch. Device rate-limit state is shared across tiles in arrival order of homes. */
export function planBatch(args: {
  readonly records: readonly DecodedRecord[];
  readonly tiles: Readonly<Record<string, TileStore>>;
  readonly devices: Readonly<Record<string, DeviceState>>;
  readonly now: number;
  readonly stage: string;
  readonly hashSalt: string;
}): BatchPlan {
  const unscoped = bump(
    'InvalidEvent',
    args.records.filter((record) => record.drop === 'invalid' && record.home === null).length,
  );
  const lateOrphan = bump(
    'LateEventDropped',
    args.records.filter((record) => record.drop === 'late' && record.home === null).length,
  );
  let devices = args.devices;
  const tiles: TilePlan[] = [];
  for (const home of homesOf(args.records)) {
    const plan = planTile({
      home,
      records: args.records.filter((record) => record.home === home),
      store: args.tiles[home] ?? emptyTile(),
      devices,
      now: args.now,
      stage: args.stage,
      hashSalt: args.hashSalt,
    });
    const next: Record<string, DeviceState> = { ...devices };
    for (const put of plan.devicePuts) next[put.did] = put.state;
    devices = next;
    tiles.push(plan);
  }
  return { tiles, unscoped: [...unscoped, ...lateOrphan] };
}
