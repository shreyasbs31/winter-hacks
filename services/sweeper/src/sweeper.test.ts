import { applyBatch, settle, type Cluster, type Clusters } from '@kohra/core/cluster';
import {
  AlertLevel,
  DomainClusterEnded,
  Event,
  TileState,
  config,
  td5EventStopped,
  topics,
  type DomainPutEventsEntry,
} from '@kohra/core/contracts';
import { kmhToMs } from '@kohra/core/physics';
import { clusterTtlEpochS, expiryKey, retainedGapMs } from '@kohra/hazard/clock';
import { ConflictError } from '@kohra/hazard/errors';
import { clusterItem, readCluster } from '@kohra/hazard/item';
import { snapshotKey, tileSnapshot } from '@kohra/hazard/tile';
import { emptyMeta, type StoredCluster, type TileMeta, type TileStore } from '@kohra/hazard/types';
import { describe, expect, it } from 'vitest';
import { liveBrake } from './live-brake';
import type { SweeperPorts } from './ports';
import { runSweep } from './run';
import { readEnv } from './handler';

const td = td5EventStopped;
const HOME = td.home;
const SEC = 1000;
const MINUTE_MS = 60 * SEC;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function hz(n: number): string {
  return `01JFX7Q8M3K2W9V4T6R1${String(n).padStart(6, '0')}`;
}

function stream(did: string, patch: Record<string, unknown>) {
  const flagPatch = isRecord(patch.flags) ? patch.flags : {};
  const flags = { ...td.flags, sim: true, ...flagPatch };
  return { ...Event.parse({ ...td, ...patch, flags }), did };
}

function only(clusters: Clusters): Cluster {
  const list = Object.values(clusters);
  if (list.length !== 1 || list[0] === undefined) throw new Error('expected one cluster');
  return list[0];
}

function stored(cluster: Cluster, ver = 1, sent: readonly string[] = []): StoredCluster {
  return { ver, sent: [...sent].sort(), cluster };
}

function metaAt(
  clusters: readonly StoredCluster[],
  now: number,
  lastPublishedAt: number,
  seq = 1,
): TileMeta {
  const map: Record<string, Cluster> = {};
  for (const item of clusters) map[item.cluster.id] = item.cluster;
  return {
    seq,
    lastPublishedAt,
    stored: true,
    published: snapshotKey(tileSnapshot(map, now)),
  };
}

function hard(did: string, n: number, t: number, way: number): ReturnType<typeof stream> {
  return stream(did, {
    type: 'HARD_BRAKE',
    hz: hz(n),
    seq: 0,
    t,
    ref: null,
    spd: 15,
    spdBefore: null,
    decel: td.decel,
    road: { ...td.road, s: 1000, way },
  });
}

interface World {
  readonly tiles: Map<string, TileStore>;
  readonly publishes: { topic: string; payload: string; retain: boolean }[];
  readonly puts: string[];
  readonly domains: DomainPutEventsEntry[];
  readonly queries: string[];
  readonly sleeps: number[];
  readonly order: string[];
  readonly ttls: number[];
  readonly ports: SweeperPorts;
  conflictsLeft: number;
  throttleLeft: number;
  plainFailures: number;
  clock: number;
  tick: boolean;
  advanceOnSleep: boolean;
}

function world(opts: { clock?: number; tick?: boolean; advanceOnSleep?: boolean } = {}): World {
  const tiles = new Map<string, TileStore>();
  const box: World = {
    tiles,
    publishes: [],
    puts: [],
    domains: [],
    queries: [],
    sleeps: [],
    order: [],
    ttls: [],
    conflictsLeft: 0,
    throttleLeft: 0,
    plainFailures: 0,
    clock: opts.clock ?? 0,
    tick: opts.tick ?? false,
    advanceOnSleep: opts.advanceOnSleep ?? false,
    ports: {
      queryExpiry: (exp) => {
        box.queries.push(exp);
        const hits: { home: string; id: string }[] = [];
        for (const [home, store] of tiles) {
          for (const item of store.clusters) {
            if (expiryKey(item.cluster.expires) === exp) hits.push({ home, id: item.cluster.id });
          }
        }
        return Promise.resolve(hits);
      },
      loadTile: (home) => Promise.resolve(tiles.get(home) ?? { clusters: [], meta: emptyMeta() }),
      putCluster: (home, next, oldVer) => {
        box.order.push('cluster');
        const current = tiles.get(home) ?? { clusters: [], meta: emptyMeta() };
        if (box.conflictsLeft > 0) {
          box.conflictsLeft -= 1;
          tiles.set(home, {
            meta: current.meta,
            clusters: current.clusters.map((item) =>
              item.cluster.id === next.cluster.id ? { ...item, ver: item.ver + 4 } : item,
            ),
          });
          return Promise.reject(new ConflictError());
        }
        const existing = current.clusters.find((item) => item.cluster.id === next.cluster.id);
        if ((existing?.ver ?? 0) !== oldVer) return Promise.reject(new ConflictError());
        const item = clusterItem(home, next);
        if (typeof item.ttl === 'number') box.ttls.push(item.ttl);
        const round = readCluster(item);
        tiles.set(home, {
          meta: current.meta,
          clusters: [
            ...current.clusters.filter((row) => row.cluster.id !== next.cluster.id),
            round,
          ],
        });
        box.puts.push(next.cluster.id);
        return Promise.resolve();
      },
      putMeta: (home, meta, previous) => {
        const current = tiles.get(home) ?? { clusters: [], meta: emptyMeta() };
        if (previous.stored !== current.meta.stored) return Promise.reject(new ConflictError());
        if (previous.stored && previous.seq !== current.meta.seq) {
          return Promise.reject(new ConflictError());
        }
        tiles.set(home, { clusters: current.clusters, meta: { ...meta, stored: true } });
        return Promise.resolve();
      },
      putDomain: (entries) => {
        box.order.push('domain');
        box.domains.push(...entries);
        return Promise.resolve();
      },
      publish: (message) => {
        box.order.push(message.retain ? 'state' : 'change');
        if (message.retain && box.throttleLeft > 0) {
          box.throttleLeft -= 1;
          const err = new Error('throttled');
          err.name = 'ThrottlingException';
          return Promise.reject(err);
        }
        if (message.retain && box.plainFailures > 0) {
          box.plainFailures -= 1;
          return Promise.reject(new Error('down'));
        }
        box.publishes.push({
          topic: message.topic,
          payload: message.payload,
          retain: message.retain,
        });
        return Promise.resolve();
      },
      sleep: (ms) => {
        box.sleeps.push(ms);
        if (box.advanceOnSleep) box.clock += ms;
        return Promise.resolve();
      },
      now: () => {
        const value = box.clock;
        if (box.tick) box.clock += SEC;
        return value;
      },
    },
  };
  return box;
}

async function sweep(box: World): Promise<string[]> {
  const lines: string[] = [];
  const prev = console.log;
  console.log = (message?: unknown) => {
    lines.push(String(message));
  };
  try {
    await runSweep(box.ports, { stage: 'dev' });
    return lines;
  } finally {
    console.log = prev;
  }
}

function metricLines(lines: readonly string[]): {
  name: string;
  value: number;
  lvl: string;
  namespace: string;
}[] {
  return lines.flatMap((line) => {
    let parsed: unknown;
    try {
      parsed = JSON.parse(line);
    } catch {
      return [];
    }
    if (!isRecord(parsed) || !isRecord(parsed._aws)) return [];
    const groups = parsed._aws.CloudWatchMetrics;
    if (!Array.isArray(groups) || !isRecord(groups[0])) return [];
    const namespace = groups[0].Namespace;
    const listed = groups[0].Metrics;
    if (!Array.isArray(listed) || !isRecord(listed[0]) || typeof listed[0].Name !== 'string') {
      return [];
    }
    const name = listed[0].Name;
    const value = parsed[name];
    const lvl = parsed.lvl;
    if (typeof value !== 'number' || typeof lvl !== 'string' || typeof namespace !== 'string') {
      return [];
    }
    return [{ name, value, lvl, namespace }];
  });
}

function retained(box: World): TileState[] {
  return box.publishes
    .filter((message) => message.retain)
    .map((message) => TileState.parse(JSON.parse(message.payload)));
}

function ended(box: World) {
  return box.domains
    .filter((entry) => entry.DetailType === 'ClusterEnded')
    .map((entry) => DomainClusterEnded.parse(JSON.parse(entry.Detail)));
}

describe('Sweeper', () => {
  it('FR-TRU-03 a hard brake in the previous minute expires once and a second run is quiet', async () => {
    const t0 = Date.UTC(2026, 6, 1, 0, 0, 0);
    const cluster = only(applyBatch({}, [hard('d0', 0, t0, td.road.way)], t0));
    const sweepAt = cluster.expires + MINUTE_MS;
    const row = stored(cluster);
    const box = world({ clock: sweepAt });
    box.tiles.set(HOME, { clusters: [row], meta: metaAt([row], t0, t0) });

    const lines = await sweep(box);
    const gap = config.hazard.sweeperLoopGapS * SEC;
    expect(box.sleeps).toEqual([gap, gap, gap]);
    expect(box.puts).toEqual([cluster.id]);
    expect(box.ttls).toEqual([clusterTtlEpochS(cluster.expires)]);
    expect(box.order.indexOf('domain')).toBeLessThan(box.order.indexOf('cluster'));
    expect(box.order.indexOf('cluster')).toBeLessThan(box.order.indexOf('state'));

    const body = retained(box);
    expect(body).toHaveLength(1);
    expect(body[0]?.gh5).toBe(HOME);
    expect(body[0]?.clusters).toEqual([]);
    expect(body[0]?.cleared).toEqual([cluster.id]);
    expect(body[0]?.seq).toBe(2);
    expect(box.publishes.find((message) => message.retain)).toMatchObject({
      topic: topics.state('dev', HOME),
      retain: true,
    });
    expect(ended(box)).toEqual([
      { v: 1, clusterId: cluster.id, home: HOME, at: sweepAt, reason: 'EXPIRED' },
    ]);
    expect(box.domains.every((entry) => entry.DetailType === 'ClusterEnded')).toBe(true);

    const saved = box.tiles.get(HOME)?.clusters[0];
    expect(saved?.cluster.state).toBe('EXPIRED');
    expect(saved?.ver).toBe(2);
    expect(saved?.sent).toEqual(['ENDED']);
    const logged = lines.find((line) => line.includes(cluster.id));
    expect(logged).toContain(HOME);
    expect(logged).toContain(hz(0));
    expect(logged).not.toContain('28.07121');
    expect(logged).not.toContain('d0');

    const writes = box.puts.length;
    const messages = box.publishes.length;
    const notices = box.domains.length;
    await sweep(box);
    expect(box.puts).toHaveLength(writes);
    expect(box.publishes).toHaveLength(messages);
    expect(box.domains).toHaveLength(notices);
    expect(box.tiles.get(HOME)?.clusters[0]?.ver).toBe(2);
  });

  it('FR-TRU-03, FR-DET-05, EC-16 a stop expires ttl.redS after its heartbeat, not ttl.amberS', async () => {
    const t0 = Date.UTC(2026, 3, 2, 0, 0, 0);
    const hbT = t0 + 20 * SEC;
    const cluster = only(
      applyBatch(
        {},
        [
          stream('d0', {
            type: 'STOPPED',
            hz: hz(1),
            seq: 0,
            t: t0,
            road: { ...td.road, s: 1000 },
          }),
          stream('d0', {
            type: 'HEARTBEAT',
            hz: hz(1),
            seq: 1,
            t: hbT,
            road: { ...td.road, s: 1000 },
          }),
        ],
        hbT,
      ),
    );
    expect(cluster.expires).toBe(hbT + config.ttl.redS * SEC);
    const row = stored(cluster);
    const box = world({ clock: t0 + config.ttl.amberS * SEC + 1 });
    box.tiles.set(HOME, { clusters: [row], meta: metaAt([row], t0, t0) });
    await sweep(box);
    expect(box.puts).toEqual([]);
    expect(box.publishes).toEqual([]);
    expect(box.tiles.get(HOME)?.clusters[0]?.cluster.state).toBe('ACTIVE');

    box.clock = cluster.expires + MINUTE_MS;
    await sweep(box);
    expect(box.tiles.get(HOME)?.clusters[0]?.cluster.state).toBe('EXPIRED');
    expect(ended(box).map((notice) => notice.reason)).toEqual(['EXPIRED']);
  });

  it('FR-TRU-03 a crash expires ttl.crashS after its event, not at the hard-brake lifetime', async () => {
    const t0 = Date.UTC(2026, 3, 3, 0, 0, 0);
    const cluster = only(
      applyBatch(
        {},
        [
          stream('d0', {
            type: 'CRASH',
            hz: hz(2),
            seq: 0,
            t: t0,
            road: { ...td.road, s: 1000 },
            flags: { ...td.flags, sim: true, manual: true },
          }),
        ],
        t0,
      ),
    );
    expect(cluster.expires).toBe(t0 + config.ttl.crashS * SEC);
    const row = stored(cluster);
    const box = world({ clock: t0 + config.ttl.amberS * SEC + 1 });
    box.tiles.set(HOME, { clusters: [row], meta: metaAt([row], t0, t0) });
    await sweep(box);
    expect(box.tiles.get(HOME)?.clusters[0]?.cluster.state).toBe('ACTIVE');
    box.clock = cluster.expires + MINUTE_MS;
    await sweep(box);
    expect(box.tiles.get(HOME)?.clusters[0]?.cluster.state).toBe('EXPIRED');
    expect(ended(box)).toHaveLength(1);
  });

  it('FR-TRU-03 a cluster in the current minute whose time has not come stays active', async () => {
    const t0 = Date.UTC(2026, 0, 2, 0, 0, 0);
    const cluster = only(applyBatch({}, [hard('d0', 3, t0, td.road.way)], t0));
    const sweepAt = cluster.expires - SEC;
    expect(expiryKey(sweepAt)).toBe(expiryKey(cluster.expires));
    const row = stored(cluster);
    const box = world({ clock: sweepAt });
    box.tiles.set(HOME, { clusters: [row], meta: metaAt([row], t0, t0) });
    await sweep(box);
    expect(box.queries).toContain(expiryKey(cluster.expires));
    expect(box.puts).toEqual([]);
    expect(box.publishes).toEqual([]);
    expect(box.domains).toEqual([]);
    expect(box.tiles.get(HOME)?.clusters[0]?.cluster.state).toBe('ACTIVE');
    expect(box.tiles.get(HOME)?.clusters[0]?.ver).toBe(1);
  });

  it('FR-TRU-03 a queue-only cluster clears, and the reason is CLEARED', async () => {
    const t0 = Date.UTC(2026, 4, 4, 0, 0, 0);
    const t1 = t0 + 10 * SEC;
    const ref = `C-${hz(0)}`;
    const slow = kmhToMs(config.queue.speedKmh) - 0.5;
    const fast = kmhToMs(config.queue.speedKmh);
    const queue = (
      did: string,
      type: 'QUEUE_JOIN' | 'QUEUE_POS',
      t: number,
      s: number,
      spd: number,
    ) =>
      stream(did, {
        type,
        hz: null,
        seq: null,
        ref,
        t,
        spd,
        spdBefore: null,
        decel: null,
        road: { ...td.road, s },
      });
    let state = applyBatch(
      {},
      [
        stream('d0', { type: 'STOPPED', hz: hz(0), seq: 0, t: t0, road: { ...td.road, s: 1000 } }),
        queue('q1', 'QUEUE_JOIN', t0, 900, slow),
        queue('q2', 'QUEUE_JOIN', t0, 800, slow),
      ],
      t0,
    );
    state = applyBatch(
      state,
      [
        stream('d0', {
          type: 'RESUMED',
          hz: hz(0),
          seq: 1,
          t: t1,
          spdBefore: null,
          decel: null,
          road: { ...td.road, s: 1000 },
        }),
        queue('q1', 'QUEUE_POS', t1, 920, fast),
        queue('q2', 'QUEUE_POS', t1, 820, slow),
      ],
      t1,
    );
    const cluster = only(state);
    expect(cluster).toMatchObject({ state: 'ACTIVE', kind: 'SLOW' });
    const sweepAt = t1 + config.ttl.queueMemberS * SEC + 1;
    expect(settle(cluster, sweepAt).state).toBe('CLEARED');
    const row = stored(cluster);
    const box = world({ clock: sweepAt });
    box.tiles.set(HOME, { clusters: [row], meta: metaAt([row], t1, t1) });
    await sweep(box);
    expect(box.tiles.get(HOME)?.clusters[0]?.cluster.state).toBe('CLEARED');
    expect(ended(box).map((notice) => notice.reason)).toEqual(['CLEARED']);
    expect(retained(box)[0]?.clusters).toEqual([]);
    expect(retained(box)[0]?.cleared).toEqual([cluster.id]);
  });

  it('FR-QUE-02 two due clusters publish once and the body keeps a cluster that is not due', async () => {
    const t0 = Date.UTC(2026, 6, 2, 0, 0, 0);
    const left = only(applyBatch({}, [hard('d0', 4, t0, td.road.way)], t0));
    const right = only(applyBatch({}, [hard('d1', 5, t0, td.road.way + 1)], t0));
    const staying = only(
      applyBatch(
        {},
        [
          stream('d2', {
            type: 'STOPPED',
            hz: hz(6),
            seq: 0,
            t: t0,
            road: { ...td.road, s: 1000, way: td.road.way + 2 },
          }),
        ],
        t0,
      ),
    );
    const rows = [stored(left), stored(right), stored(staying)];
    const sweepAt = left.expires + MINUTE_MS;
    const box = world({ clock: sweepAt });
    box.tiles.set(HOME, { clusters: rows, meta: metaAt(rows, t0, t0) });
    await sweep(box);
    const bodies = retained(box);
    expect(bodies).toHaveLength(1);
    expect(bodies[0]?.clusters.map((place) => place.id)).toEqual([staying.id]);
    expect(bodies[0]?.cleared).toEqual([left.id, right.id].sort());
    expect(box.puts).toHaveLength(2);
  });

  it('FR-QUE-02 a recent tile waits, a throttle is tried once, and any other error is not', async () => {
    const t0 = Date.UTC(2026, 6, 3, 0, 0, 0);
    const cluster = only(applyBatch({}, [hard('d0', 7, t0, td.road.way)], t0));
    const sweepAt = cluster.expires + MINUTE_MS;
    const row = stored(cluster);
    const gap = retainedGapMs();
    const box = world({ clock: sweepAt });
    box.throttleLeft = 2;
    box.tiles.set(HOME, {
      clusters: [row],
      meta: metaAt([row], t0, sweepAt - gap / 2),
    });
    await expect(sweep(box)).rejects.toThrow('throttled');
    expect(box.sleeps.slice(0, 2)).toEqual([gap / 2, gap]);
    expect(box.order.filter((step) => step === 'state')).toEqual(['state', 'state']);
    expect(box.publishes.filter((message) => message.retain)).toEqual([]);

    const plain = world({ clock: sweepAt });
    plain.plainFailures = 1;
    plain.tiles.set(HOME, { clusters: [row], meta: metaAt([row], t0, t0) });
    await expect(sweep(plain)).rejects.toThrow('down');
    expect(plain.order.filter((step) => step === 'state')).toEqual(['state']);
    expect(plain.sleeps.some((ms) => ms === gap)).toBe(false);
  });

  it('FR-TRU-03 a lost conditional write reloads once at the same time and lands one version', async () => {
    const t0 = Date.UTC(2026, 8, 1, 0, 0, 10);
    const cluster = only(applyBatch({}, [hard('d0', 8, t0, td.road.way)], t0));
    const sweepAt = cluster.expires + MINUTE_MS;
    const row = stored(cluster);
    const box = world({ clock: sweepAt, tick: true });
    box.conflictsLeft = 1;
    box.tiles.set(HOME, { clusters: [row], meta: metaAt([row], t0, t0) });
    await sweep(box);
    const saved = box.tiles.get(HOME)?.clusters[0];
    expect(box.puts).toEqual([cluster.id]);
    expect(saved?.ver).toBe(6);
    expect(saved?.cluster.state).toBe('EXPIRED');
    expect(saved?.cluster.updated).toBe(sweepAt);
    expect(box.tiles.get(HOME)?.meta.lastPublishedAt).toBe(sweepAt + SEC);
    expect(box.domains).toHaveLength(2);
    expect(ended(box).every((notice) => notice.at === sweepAt && notice.reason === 'EXPIRED')).toBe(
      true,
    );
  });

  it('FR-TRU-03 an ended cluster from the index does not change version or end again', async () => {
    const t0 = Date.UTC(2026, 8, 2, 0, 0, 0);
    const opened = only(applyBatch({}, [hard('d0', 9, t0, td.road.way)], t0));
    const sweepAt = opened.expires + MINUTE_MS;
    const endedCluster = settle(opened, sweepAt);
    const row = stored(endedCluster, 3, ['ENDED']);
    const box = world({ clock: sweepAt });
    box.tiles.set(HOME, { clusters: [row], meta: metaAt([row], sweepAt, sweepAt, 4) });
    await sweep(box);
    expect(box.puts).toEqual([]);
    expect(box.domains).toEqual([]);
    expect(box.publishes).toEqual([]);
    expect(box.tiles.get(HOME)?.clusters[0]?.ver).toBe(3);
    expect(box.queries).toContain(expiryKey(opened.expires));
  });

  it('FR-TRU-03 a roadless crash ends, is listed cleared, and is not a tile place', async () => {
    const t0 = Date.UTC(2026, 8, 3, 0, 0, 0);
    const cluster = only(
      applyBatch(
        {},
        [
          stream('d9', {
            type: 'CRASH',
            hz: hz(9),
            seq: 0,
            t: t0,
            road: null,
            flags: { ...td.flags, sim: true, manual: true },
          }),
        ],
        t0,
      ),
    );
    expect(cluster.road).toBeNull();
    const sweepAt = cluster.expires + MINUTE_MS;
    const row = stored(cluster);
    const box = world({ clock: sweepAt });
    box.tiles.set(HOME, { clusters: [row], meta: metaAt([row], t0, t0) });
    await sweep(box);
    expect(box.tiles.get(HOME)?.clusters[0]?.cluster.state).toBe('EXPIRED');
    expect(ended(box).map((notice) => notice.reason)).toEqual(['EXPIRED']);
    expect(retained(box)[0]?.clusters).toEqual([]);
    expect(retained(box)[0]?.cleared).toEqual([cluster.id]);
    expect(box.order).not.toContain('change');
    expect(box.domains.every((entry) => entry.DetailType === 'ClusterEnded')).toBe(true);
  });

  it('FR-SOS-06 a fog pileup on a loaded tile is a gauge and not a domain event', async () => {
    const t0 = Date.UTC(2026, 6, 4, 0, 0, 0);
    const fog = (n: number, s: number) =>
      stream(`car-${n}`, {
        type: 'STOPPED',
        hz: hz(n),
        seq: 0,
        t: t0,
        road: { ...td.road, s },
        flags: { ...td.flags, sim: true, fog: true },
      });
    const pile = only(applyBatch({}, [fog(1, 1000), fog(2, 1040), fog(3, 1080)], t0));
    expect(pile).toMatchObject({ state: 'ACTIVE', lvl: 'RED', fog: true });
    const brake = only(applyBatch({}, [hard('d0', 4, t0, td.road.way + 1)], t0));
    const rows = [stored(pile), stored(brake)];
    const box = world({ clock: brake.expires + MINUTE_MS });
    box.tiles.set(HOME, { clusters: rows, meta: metaAt(rows, t0, t0) });
    const lines = await sweep(box);
    const metrics = metricLines(lines);
    expect(
      metrics.filter((point) => point.name === 'ClustersActive' && point.lvl === 'RED'),
    ).toEqual([{ name: 'ClustersActive', value: 1, lvl: 'RED', namespace: 'KOHRA/dev' }]);
    expect(
      metrics.filter((point) => point.name === 'PileupsForming' && point.lvl === 'RED'),
    ).toEqual([{ name: 'PileupsForming', value: 1, lvl: 'RED', namespace: 'KOHRA/dev' }]);
    expect(box.domains.some((entry) => entry.DetailType === 'PileupForming')).toBe(false);
    expect(metrics.filter((point) => point.namespace === 'KOHRA/dev')).toHaveLength(
      AlertLevel.options.length * 2,
    );
  });

  it('FR-TRU-03 one invocation sleeps three gaps and queries each minute from the clock', async () => {
    const start = Date.UTC(2026, 0, 1, 0, 0, 50);
    const box = world({ clock: start, advanceOnSleep: true });
    const lines = await sweep(box);
    const gap = config.hazard.sweeperLoopGapS * SEC;
    expect(box.sleeps).toEqual([gap, gap, gap]);
    let t = start;
    const expected: string[] = [];
    for (let pass = 0; pass < config.hazard.sweeperLoops; pass += 1) {
      expected.push(expiryKey(t), expiryKey(t - MINUTE_MS));
      if (pass + 1 < config.hazard.sweeperLoops) t += gap;
    }
    expect(box.queries).toEqual(expected);
    expect(box.queries[1]).toBe('EXP#202512312359');
    const metrics = metricLines(lines);
    expect(metrics).toHaveLength(AlertLevel.options.length * 2);
    expect(metrics.every((point) => point.value === 0)).toBe(true);
    expect(lines.some((line) => line.includes('28.07121'))).toBe(false);
  });

  it('FR-TRU-03 the live check is a simulated hard brake on tdbmz, away from the old stop', () => {
    const now = Date.UTC(2026, 5, 1, 12, 0, 0);
    const event = liveBrake(now);
    expect(event.type).toBe('HARD_BRAKE');
    expect(event.home).toBe('tdbmz');
    expect(event.gh5).toBe('tdbmz');
    expect(event.flags.sim).toBe(true);
    expect(event.flags.test).toBe(false);
    expect(Math.abs(event.road.s - 1534.2)).toBeGreaterThan(500);
    expect(['ttnfv', 'tsyz8', 'tdm5v', 'tszhr']).not.toContain(event.home);
  });

  it('NFR-07 the sweeper environment has tables, the bus and no hash salt', () => {
    expect(() => readEnv({})).toThrow(/missing KOHRA_STAGE/);
    const env = readEnv({
      KOHRA_STAGE: 'dev',
      KOHRA_HAZARDS_TABLE: 'kohra-hazards-dev',
      KOHRA_DEVICES_TABLE: 'kohra-devices-dev',
      KOHRA_BUS_NAME: 'kohra-bus-dev',
      AWS_REGION: 'ap-south-1',
    });
    expect(env.stage).toBe('dev');
    expect(env.iotEndpoint).toBe('');
    expect(env).not.toHaveProperty('hashSalt');
  });
});
