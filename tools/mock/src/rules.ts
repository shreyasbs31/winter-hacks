import {
  Ack,
  ClusterChange,
  Event,
  EvtTopicEventType,
  HzPayload,
  ResponderEvent,
  TileCluster,
  TileState,
  config,
  topics,
  type Gh5,
} from '@kohra/core/contracts';
import {
  applyBatch,
  listedAsCleared,
  memberHzs,
  publishable,
  settle,
  type ClusterAck,
  type ClusterInput,
  type Clusters,
  type StreamEvent,
} from '@kohra/core/cluster';
import type { Aedes, Client, PublishPacket } from 'aedes';

const STAGE = 'local';
const FAST = new Set<string>(EvtTopicEventType.options);
const SWEEP_MS = 15_000;

export interface LocalRules {
  stop(): void;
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

function clusterChange(cluster: TileCluster, gh5: Gh5): ClusterChange {
  return ClusterChange.parse({ ...cluster, gh5 });
}

/**
 * Local stand-in for the five IoT rules and the Hazard Service (TD 5, TD 10).
 * Fast path republishes to `hz` with `sts` and never `did`. State path applies
 * `core/cluster` and publishes retained TileState plus `ops/clusters`.
 */
export function attachLocalRules(
  broker: Aedes,
  log: (line: string) => void = () => undefined,
): LocalRules {
  const byHome = new Map<Gh5, Clusters>();
  const seqByHome = new Map<Gh5, number>();
  const lastPublishAt = new Map<Gh5, number>();
  const pendingPublish = new Map<Gh5, ReturnType<typeof setTimeout>>();
  const dirtyHomes = new Set<Gh5>();
  const retainedGapMs = 1000 / config.hazard.retainedPerTilePerS;

  const publish = (topic: string, payload: unknown, retain: boolean, qos: 0 | 1): void => {
    broker.publish(
      {
        cmd: 'publish',
        topic,
        payload: Buffer.from(JSON.stringify(payload)),
        qos,
        retain,
        dup: false,
      },
      () => undefined,
    );
  };

  const publishHomeNow = (home: Gh5, now: number): void => {
    const clusters = byHome.get(home) ?? {};
    const snap = snapshot(clusters, now);
    const seq = (seqByHome.get(home) ?? 0) + 1;
    seqByHome.set(home, seq);
    lastPublishAt.set(home, now);
    dirtyHomes.delete(home);
    const state = TileState.parse({
      v: 1,
      gh5: home,
      seq,
      ts: now,
      clusters: snap.clusters,
      cleared: snap.cleared,
    });
    publish(topics.state(STAGE, home), state, true, 1);
    for (const cluster of snap.clusters) {
      publish(topics.opsClusters(STAGE), clusterChange(cluster, home), false, 0);
    }
    for (const id of snap.cleared) {
      const ended = clusters[id];
      if (!ended || !publishable(ended)) continue;
      publish(
        topics.opsClusters(STAGE),
        ClusterChange.parse({
          id: ended.id,
          lvl: ended.lvl,
          kind: ended.kind,
          state: ended.state,
          road: {
            way: ended.road.way,
            dir: ended.road.dir,
            layer: ended.road.layer,
            cls: ended.road.cls,
          },
          head: ended.head,
          tail: ended.tail,
          qlen: ended.qlen,
          members: Object.keys(ended.members).length,
          warned: ended.warnedBy.length,
          hzs: memberHzs(ended),
          since: ended.since,
          updated: ended.updated,
          expires: ended.expires,
          gh5: home,
        }),
        false,
        0,
      );
    }
  };

  const publishHome = (home: Gh5, now: number): void => {
    dirtyHomes.add(home);
    const last = lastPublishAt.get(home);
    if (last !== undefined && now - last < retainedGapMs) {
      if (!pendingPublish.has(home)) {
        const wait = retainedGapMs - (now - last);
        const timer = setTimeout(() => {
          pendingPublish.delete(home);
          if (dirtyHomes.has(home)) publishHomeNow(home, Date.now());
        }, wait);
        timer.unref();
        pendingPublish.set(home, timer);
      }
      return;
    }
    const pending = pendingPublish.get(home);
    if (pending) {
      clearTimeout(pending);
      pendingPublish.delete(home);
    }
    publishHomeNow(home, now);
  };

  const applyHome = (home: Gh5, inputs: readonly ClusterInput[], now: number): void => {
    const prev = byHome.get(home) ?? {};
    const next = applyBatch(prev, inputs, now);
    byHome.set(home, next);
    publishHome(home, now);
  };

  const onPublish = (packet: PublishPacket, client: Client | null): void => {
    if (client === null) return;
    const topic = packet.topic;
    const now = Date.now();
    let raw: unknown;
    try {
      raw = JSON.parse(packet.payload.toString());
    } catch {
      return;
    }

    const evtPrefix = `kohra/v1/${STAGE}/evt/`;
    if (topic.startsWith(evtPrefix) && topic.length === evtPrefix.length + 5) {
      const parsed = Event.safeParse(raw);
      if (!parsed.success) return;
      const event = parsed.data;
      if (!FAST.has(event.type)) return;
      const hz = HzPayload.parse({ ...event, sts: now });
      publish(topics.hz(STAGE, event.gh5), hz, false, 1);
      const stream: StreamEvent = { ...event, did: client.id };
      applyHome(event.home, [stream], now);
      log(`[mock] fast ${event.type} -> ${topics.hz(STAGE, event.gh5)}`);
      return;
    }

    if (topic === topics.ruleEvtState(STAGE)) {
      const parsed = Event.safeParse(raw);
      if (!parsed.success) return;
      const stream: StreamEvent = { ...parsed.data, did: client.id };
      applyHome(parsed.data.home, [stream], now);
      return;
    }

    if (topic === topics.ruleAck(STAGE)) {
      const parsed = Ack.safeParse(raw);
      if (!parsed.success) return;
      const ack: ClusterAck = {
        type: 'ACK',
        ref: parsed.data.ref,
        warnedId: client.id,
      };
      applyHome(parsed.data.home, [ack], now);
      return;
    }

    if (topic === topics.ruleRevt(STAGE)) {
      const parsed = ResponderEvent.safeParse(raw);
      if (!parsed.success) return;
      const hz = HzPayload.parse({ ...parsed.data, sts: now });
      publish(topics.hz(STAGE, parsed.data.gh5), hz, false, 1);
      applyHome(parsed.data.home, [parsed.data], now);
      log(`[mock] revt ${parsed.data.type} -> ${topics.hz(STAGE, parsed.data.gh5)}`);
    }
  };

  broker.on('publish', onPublish);

  const sweep = setInterval(() => {
    const now = Date.now();
    for (const [home, clusters] of byHome) {
      const next: Record<string, Clusters[string]> = {};
      let changed = false;
      for (const [id, cluster] of Object.entries(clusters)) {
        const settled = settle(cluster, now);
        next[id] = settled;
        if (settled !== cluster) changed = true;
      }
      if (!changed) continue;
      byHome.set(home, next);
      publishHome(home, now);
    }
  }, SWEEP_MS);
  sweep.unref();

  return {
    stop() {
      clearInterval(sweep);
      for (const timer of pendingPublish.values()) clearTimeout(timer);
      pendingPublish.clear();
      broker.removeListener('publish', onPublish);
    },
  };
}
