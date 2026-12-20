import {
  Ack,
  Event,
  HzPayload,
  TileCluster,
  TileState,
  config,
  topics,
  type Event as EventType,
  type Gh5,
} from '@kohra/core/contracts';
import {
  applyBatch,
  listedAsCleared,
  memberHzs,
  publishable,
  type ClusterAck,
  type ClusterInput,
  type Clusters,
  type StreamEvent,
} from '@kohra/core/cluster';
import { sampleLatencyMs, fitLatencyLogNormal, type LogNormalFit } from './latency';
import type { Rng } from './rng';
import type { VirtualDevice } from './device';

interface Timed<T> {
  readonly atMs: number;
  readonly item: T;
}

export interface BusMetrics {
  readonly events: EventType[];
  readonly acks: Ack[];
  readonly latenciesMs: number[];
  readonly statePublishMs: readonly { readonly gh5: Gh5; readonly atMs: number }[];
  clusterCount: number;
}

export interface InProcessBus {
  publishEvent(event: EventType, did: string, nowMs: number): void;
  publishAck(ack: Ack, did: string, nowMs: number): void;
  advance(nowMs: number, devices: readonly VirtualDevice[]): void;
  metrics(): BusMetrics;
  clusters(): Clusters;
}

function tileCluster(cluster: Clusters[string]): TileCluster | null {
  if (!publishable(cluster)) return null;
  return TileCluster.parse({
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
}

function snapshot(clusters: Clusters, now: number): { clusters: TileCluster[]; cleared: string[] } {
  const active = Object.values(clusters)
    .filter((cluster) => cluster.state === 'ACTIVE' && publishable(cluster))
    .sort((a, b) => (a.id < b.id ? -1 : 1))
    .flatMap((cluster) => {
      const parsed = tileCluster(cluster);
      return parsed ? [parsed] : [];
    });
  const cleared = Object.values(clusters)
    .filter((cluster) => listedAsCleared(cluster, now))
    .map((cluster) => cluster.id)
    .sort();
  return { clusters: active, cleared };
}

const FAST = new Set(['HARD_BRAKE', 'STOPPED', 'CRASH', 'RESUMED']);
const MS_PER_S = 1000;

function retainedGapMs(): number {
  return MS_PER_S / config.hazard.retainedPerTilePerS;
}

function hzGh5(payload: unknown): Gh5 | null {
  const parsed = HzPayload.safeParse(payload);
  if (!parsed.success) return null;
  return parsed.data.gh5;
}

export function createInProcessBus(rng: Rng): InProcessBus {
  const fit: LogNormalFit = fitLatencyLogNormal();
  let pendingEvents: Timed<{ event: EventType; did: string; publishedAt: number }>[] = [];
  let pendingAcks: Timed<{ ack: Ack; did: string }>[] = [];
  let pendingFast: Timed<{ payload: unknown; gh5: Gh5 }>[] = [];
  let pendingState: Timed<{ payload: unknown; gh5: Gh5 }>[] = [];
  const byHome = new Map<Gh5, Clusters>();
  const seqByHome = new Map<Gh5, number>();
  const lastStateAt = new Map<Gh5, number>();
  const dirtyHomes = new Set<Gh5>();
  const events: EventType[] = [];
  const acks: Ack[] = [];
  const latenciesMs: number[] = [];
  const statePublishMs: { gh5: Gh5; atMs: number }[] = [];
  let clusterCount = 0;

  const delay = (nowMs: number): number => nowMs + sampleLatencyMs(rng, fit);

  const emitState = (home: Gh5, nowMs: number): void => {
    const clusters = byHome.get(home) ?? {};
    const snap = snapshot(clusters, nowMs);
    const seq = (seqByHome.get(home) ?? 0) + 1;
    seqByHome.set(home, seq);
    const state = TileState.parse({
      v: 1,
      gh5: home,
      seq,
      ts: nowMs,
      clusters: snap.clusters,
      cleared: snap.cleared,
    });
    lastStateAt.set(home, nowMs);
    statePublishMs.push({ gh5: home, atMs: nowMs });
    pendingState.push({ atMs: delay(nowMs), item: { payload: state, gh5: home } });
  };

  const flushDirty = (nowMs: number): void => {
    const gap = retainedGapMs();
    for (const home of [...dirtyHomes]) {
      const last = lastStateAt.get(home);
      if (last !== undefined && nowMs - last < gap) continue;
      dirtyHomes.delete(home);
      emitState(home, nowMs);
    }
  };

  return {
    publishEvent(event, did, nowMs) {
      Event.parse(event);
      events.push(event);
      pendingEvents.push({ atMs: delay(nowMs), item: { event, did, publishedAt: nowMs } });
      if (FAST.has(event.type)) {
        const payload = { ...event, sts: nowMs };
        pendingFast.push({ atMs: delay(nowMs), item: { payload, gh5: event.gh5 } });
      }
    },
    publishAck(ack, did, nowMs) {
      Ack.parse(ack);
      acks.push(ack);
      if (ack.src === 'fast') latenciesMs.push(Math.max(0, ack.play - ack.et));
      pendingAcks.push({ atMs: delay(nowMs), item: { ack, did } });
    },
    advance(nowMs, devices) {
      const dueEvents = pendingEvents.filter((row) => row.atMs <= nowMs);
      pendingEvents = pendingEvents.filter((row) => row.atMs > nowMs);
      const dueAcks = pendingAcks.filter((row) => row.atMs <= nowMs);
      pendingAcks = pendingAcks.filter((row) => row.atMs > nowMs);

      const inputsByHome = new Map<Gh5, ClusterInput[]>();
      for (const row of dueEvents) {
        const stream: StreamEvent = { ...row.item.event, did: row.item.did };
        const home = row.item.event.home;
        const list = inputsByHome.get(home) ?? [];
        list.push(stream);
        inputsByHome.set(home, list);
      }
      for (const row of dueAcks) {
        const ackInput: ClusterAck = {
          type: 'ACK',
          ref: row.item.ack.ref,
          warnedId: row.item.did,
        };
        const home = row.item.ack.home;
        const list = inputsByHome.get(home) ?? [];
        list.push(ackInput);
        inputsByHome.set(home, list);
      }

      for (const [home, inputs] of inputsByHome) {
        const prev = byHome.get(home) ?? {};
        const next = applyBatch(prev, inputs, nowMs);
        byHome.set(home, next);
        dirtyHomes.add(home);
      }
      flushDirty(nowMs);

      const dueFast = pendingFast.filter((row) => row.atMs <= nowMs);
      pendingFast = pendingFast.filter((row) => row.atMs > nowMs);
      for (const row of dueFast) {
        const gh5 = hzGh5(row.item.payload) ?? row.item.gh5;
        for (const device of devices) {
          if (!device.coversTile(gh5)) continue;
          device.onHz(row.item.payload, nowMs);
        }
      }
      const dueState = pendingState.filter((row) => row.atMs <= nowMs);
      pendingState = pendingState.filter((row) => row.atMs > nowMs);
      for (const row of dueState) {
        for (const device of devices) {
          if (!device.coversTile(row.item.gh5)) continue;
          device.onState(row.item.payload, nowMs);
        }
      }

      clusterCount = 0;
      for (const clusters of byHome.values()) {
        clusterCount += Object.values(clusters).filter((c) => c.state === 'ACTIVE').length;
      }
    },
    metrics() {
      return { events, acks, latenciesMs, statePublishMs, clusterCount };
    },
    clusters() {
      const merged: Record<string, Clusters[string]> = {};
      for (const clusters of byHome.values()) Object.assign(merged, clusters);
      return merged;
    },
  };
}

export function evtTopic(gh5: Gh5): string {
  return topics.evt('local', gh5);
}
