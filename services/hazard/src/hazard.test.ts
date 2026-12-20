import {
  DomainClusterOpened,
  DomainCrashConfirmed,
  DomainCrashReported,
  DomainPileupForming,
  TileState,
  config,
  td5EventStopped,
  topics,
  type DomainPutEventsEntry,
} from '@kohra/core/contracts';
import { kmhToMs } from '@kohra/core/physics';
import { describe, expect, it } from 'vitest';
import { canon } from './canon';
import { retainedGapMs } from './clock';
import { decodeRecord } from './decode';
import { ConflictError } from './errors';
import { hashWarnedId } from './hash';
import { kinesisRecords, readEnv } from './handler';
import { clusterItem, readCluster } from './item';
import { planBatch, planTile } from './plan';
import { runBatch, type HazardEnv, type HazardPorts } from './run';
import {
  emptyMeta,
  emptyTile,
  type DeviceState,
  type RawRecord,
  type StageFlags,
  type TileStore,
} from './types';

const td = td5EventStopped;
const HOME = td.home;
const NOW = td.t + 5_000;
const FLAGS: StageFlags = { testAreas: true, simulation: true };
const ENV: HazardEnv = { stage: 'dev', flags: FLAGS, hashSalt: 'salt' };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function hz(n: number): string {
  return `01HAZARD${String(n).padStart(18, '0')}`;
}

function event(patch: Record<string, unknown> = {}): Record<string, unknown> {
  const t = typeof patch.t === 'number' ? patch.t : td.t;
  const flags = {
    ...td.flags,
    sim: true,
    ...(isRecord(patch.flags) ? patch.flags : {}),
  };
  const sts = typeof patch.sts === 'number' ? patch.sts : t + 1_000;
  return { ...td, did: 'device-1', ...patch, t, sts, flags };
}

function raw(body: unknown, partitionKey: string = HOME): RawRecord {
  return { json: JSON.stringify(body), partitionKey };
}

function fold(
  records: RawRecord[],
  store: TileStore = emptyTile(),
  devices: Record<string, DeviceState> = {},
  now: number = NOW,
) {
  const decoded = records.map((record) => decodeRecord(record, FLAGS));
  const plan = planBatch({
    records: decoded,
    tiles: { [HOME]: store },
    devices,
    now,
    stage: 'dev',
    hashSalt: 'salt',
  });
  const tile = plan.tiles.find((item) => item.home === HOME);
  if (tile === undefined) throw new Error('expected a plan for the home tile');
  return tile;
}

function counted(records: RawRecord[], name: string): number {
  return fold(records)
    .metrics.filter((point) => point.name === name)
    .reduce((sum, point) => sum + point.value, 0);
}

function stateOf(records: RawRecord[], store?: TileStore): TileState {
  const tile = fold(records, store);
  expect(tile.state).not.toBeNull();
  return TileState.parse(JSON.parse(tile.state?.payload ?? ''));
}

interface Memory {
  readonly ports: HazardPorts;
  readonly tiles: Map<string, TileStore>;
  readonly publishes: {
    readonly topic: string;
    readonly payload: string;
    readonly retain: boolean;
  }[];
  readonly puts: string[];
  conflictsLeft: number;
}

function memory(): Memory {
  const tiles = new Map<string, TileStore>();
  const devices = new Map<string, DeviceState>();
  const publishes: Memory['publishes'] = [];
  const puts: string[] = [];
  const world: Memory = {
    tiles,
    publishes,
    puts,
    conflictsLeft: 0,
    ports: {
      loadTile: (home) => Promise.resolve(tiles.get(home) ?? emptyTile()),
      loadDevices: (dids) => {
        const found: Record<string, DeviceState> = {};
        for (const did of dids) {
          const state = devices.get(did);
          if (state !== undefined) found[did] = state;
        }
        return Promise.resolve(found);
      },
      putCluster: (home, stored, oldVer) => {
        if (world.conflictsLeft > 0) {
          world.conflictsLeft -= 1;
          return Promise.reject(new ConflictError());
        }
        const current = tiles.get(home) ?? emptyTile();
        const existing = current.clusters.find((item) => item.cluster.id === stored.cluster.id);
        if ((existing?.ver ?? 0) !== oldVer) return Promise.reject(new ConflictError());
        const round = readCluster(
          JSON.parse(JSON.stringify(clusterItem(home, stored))) as Record<string, unknown>,
        );
        tiles.set(home, {
          meta: current.meta,
          clusters: [
            ...current.clusters.filter((item) => item.cluster.id !== stored.cluster.id),
            round,
          ],
        });
        puts.push(stored.cluster.id);
        return Promise.resolve();
      },
      putDevice: (did, state, _ttl, oldVer) => {
        const current = devices.get(did);
        if ((current?.ver ?? 0) !== oldVer) return Promise.reject(new ConflictError());
        devices.set(did, state);
        return Promise.resolve();
      },
      putMeta: (home, meta, previous) => {
        const current = tiles.get(home) ?? emptyTile();
        if (previous.stored !== current.meta.stored) return Promise.reject(new ConflictError());
        if (previous.stored && previous.seq !== current.meta.seq)
          return Promise.reject(new ConflictError());
        tiles.set(home, { clusters: current.clusters, meta: { ...meta, stored: true } });
        return Promise.resolve();
      },
      publish: (message) => {
        publishes.push(message);
        return Promise.resolve();
      },
      putDomain: () => Promise.resolve(),
      sleep: () => Promise.resolve(),
      now: () => NOW,
    },
  };
  return world;
}

describe('Hazard Service', () => {
  it('FR-TRU-01 a record that is not an event is dropped and counted', () => {
    expect(counted([raw('{')], 'InvalidEvent')).toBe(1);
    expect(fold([raw('{')]).clusterPuts).toEqual([]);
    expect(counted([raw(event({ spdBefore: null }))], 'InvalidEvent')).toBe(1);
    const mismatch = decodeRecord(raw(event(), 'zzzzz'), FLAGS);
    expect(mismatch.drop).toBe('invalid');
    expect(mismatch.accepted).toBeNull();
  });

  it('FR-TRU-01 FR-RES-04 a future event and a late STOPPED are dropped, and the late window boundary is kept', () => {
    const sts = td.t + 1_000;
    const future = event({ t: sts + config.val.maxClockSkewS * 1000 + 1, sts });
    const late = event({ t: sts - config.late.stopMaxS * 1000 - 1, sts });
    const edge = event({ t: sts - config.late.stopMaxS * 1000, sts });
    expect(decodeRecord(raw(future), FLAGS).drop).toBe('late');
    expect(decodeRecord(raw(late), FLAGS).drop).toBe('late');
    expect(decodeRecord(raw(edge), FLAGS).accepted).not.toBeNull();
    expect(counted([raw(future), raw(late)], 'LateEventDropped')).toBe(2);
  });

  it('FR-RES-04 a 3-minute-old STOPPED is kept and a 90-second-old HARD_BRAKE is dropped', () => {
    const sts = td.t + 1_000;
    const stopped = event({ t: sts - 180_000, sts });
    const brake = event({
      type: 'HARD_BRAKE',
      t: sts - 90_000,
      sts,
      decel: 4.2,
      spdBefore: td.spdBefore,
    });
    expect(decodeRecord(raw(stopped), FLAGS).accepted).not.toBeNull();
    expect(decodeRecord(raw(brake), FLAGS).drop).toBe('late');
  });

  it('FR-TRU-01 STOPPED under 25 km/h is dropped, and a test area accepts 15 km/h', () => {
    const under = kmhToMs(config.stop.priorSpeedKmh) - 0.01;
    const exact = kmhToMs(config.stop.priorSpeedKmh);
    const testSpeed = kmhToMs(config.test.stopPriorSpeedKmh);
    expect(decodeRecord(raw(event({ spdBefore: under })), FLAGS).drop).toBe('invalid');
    expect(decodeRecord(raw(event({ spdBefore: exact })), FLAGS).accepted?.kind).toBe('phone');
    const tested = event({
      spdBefore: testSpeed,
      flags: { ...td.flags, sim: true, test: true },
    });
    expect(decodeRecord(raw(tested), FLAGS).accepted?.kind).toBe('phone');
    expect(decodeRecord(raw(tested), { testAreas: false, simulation: true }).drop).toBe('invalid');
    const simulated = event();
    expect(decodeRecord(raw(simulated), { testAreas: true, simulation: false }).drop).toBe(
      'invalid',
    );
    const real = event({ flags: { ...td.flags, sim: false } });
    expect(decodeRecord(raw(real), { testAreas: false, simulation: false }).accepted?.kind).toBe(
      'phone',
    );
  });

  it('FR-TRU-02 the 7th new hazard in the window is dropped and a heartbeat is not', () => {
    const records = Array.from({ length: 7 }, (_, index) =>
      raw(event({ hz: hz(index + 1), t: td.t + index, seq: 1 })),
    );
    records.push(raw(event({ type: 'HEARTBEAT', hz: hz(6), seq: 2, t: td.t + 20 })));
    const tile = fold(records);
    const cluster = tile.clusterPuts[0]?.stored.cluster;
    expect(cluster?.hzs).toHaveLength(6);
    expect(cluster?.hzs).not.toContain(hz(7));
    expect(tile.devicePuts[0]?.state.recentHz).toHaveLength(6);
    expect(tile.metrics.find((point) => point.name === 'RateLimited')?.value).toBe(1);
    expect(
      tile.metrics.find(
        (point) => point.name === 'EventsIn' && point.dimensions?.type === 'HEARTBEAT',
      )?.value,
    ).toBe(1);
  });

  it('FR-RLY-05 two stops within 150 m become one cluster and a replay writes nothing', async () => {
    const first = event({ hz: hz(1), did: 'device-a', t: td.t, road: { ...td.road, s: 0 } });
    const second = event({
      hz: hz(2),
      did: 'device-b',
      t: td.t + 10,
      road: { ...td.road, s: 100 },
    });
    const opposite = event({
      hz: hz(3),
      did: 'device-c',
      t: td.t + 20,
      road: { ...td.road, dir: -1, s: 10 },
    });
    const merged = fold([raw(second), raw(first)]);
    expect(merged.clusterPuts).toHaveLength(1);
    expect(merged.clusterPuts[0]?.stored.cluster.hzs).toEqual([hz(1), hz(2)].sort());
    const apart = fold([raw(first), raw(opposite)]);
    expect(apart.clusterPuts).toHaveLength(2);

    const world = memory();
    const batch = [raw(first), raw(second)];
    await runBatch(batch, world.ports, ENV);
    const stored = canon(world.tiles.get(HOME)?.clusters);
    const writes = world.puts.length;
    const messages = world.publishes.length;
    await runBatch(batch, world.ports, ENV);
    expect(canon(world.tiles.get(HOME)?.clusters)).toBe(stored);
    expect(world.puts.length).toBe(writes);
    expect(world.publishes.length).toBe(messages);
    expect(writes).toBe(1);
    expect(messages).toBeGreaterThan(0);
  });

  it('FR-RLY-05 a lost conditional write is re-read and the batch still lands once', async () => {
    const world = memory();
    world.conflictsLeft = 1;
    await runBatch([raw(event({ hz: hz(1) }))], world.ports, ENV);
    expect(world.conflictsLeft).toBe(0);
    expect(world.tiles.get(HOME)?.clusters).toHaveLength(1);
    expect(world.puts).toHaveLength(1);
  });

  it('FR-RLY-03 the retained publish is the tile state on state/{home}', () => {
    const tile = fold([raw(event({ hz: hz(1) }))]);
    expect(tile.state).toMatchObject({
      topic: topics.state('dev', HOME),
      retain: true,
      qos: 1,
    });
    const body = TileState.parse(JSON.parse(tile.state?.payload ?? ''));
    expect(body.gh5).toBe(HOME);
    expect(body.seq).toBe(1);
    expect(body.clusters).toHaveLength(1);
    const change = tile.changes[0];
    expect(change).toMatchObject({ topic: topics.opsClusters('dev'), retain: false, qos: 0 });
  });

  it('FR-QUE-02 tile state carries the place, member hazard ids and the warned count, and waits out the 1/s limit', () => {
    const tile = fold([
      raw(event({ hz: hz(1), did: 'device-a', t: td.t, road: { ...td.road, s: 0 } })),
      raw(event({ hz: hz(2), did: 'device-b', t: td.t + 10, road: { ...td.road, s: 40 } })),
    ]);
    const body = TileState.parse(JSON.parse(tile.state?.payload ?? ''));
    const place = body.clusters[0];
    expect(place?.hzs).toEqual([hz(1), hz(2)].sort());
    expect(place?.members).toBe(2);
    expect(place?.warned).toBe(0);
    expect(place?.head.s).toBeGreaterThan(place?.tail.s ?? 0);
    expect(place?.qlen).toBeGreaterThan(0);
    expect(tile.delayMs).toBe(0);

    const stored = tile.clusterPuts[0];
    if (stored === undefined || tile.meta === null) throw new Error('expected a cluster write');
    const gap = retainedGapMs();
    const next = planTile({
      home: HOME,
      records: [
        decodeRecord(
          raw(event({ type: 'HEARTBEAT', hz: hz(2), did: 'device-b', seq: 2, t: td.t + 30 })),
          FLAGS,
        ),
      ],
      store: {
        clusters: [stored.stored],
        meta: { ...tile.meta.next, lastPublishedAt: NOW - gap / 2, stored: true },
      },
      devices: {},
      now: NOW,
      stage: 'dev',
      hashSalt: 'salt',
    });
    expect(next.delayMs).toBe(gap / 2);
    expect(next.state?.retain).toBe(true);
  });

  it('FR-TRU-03 a resumed beacon is listed in cleared and leaves the active places', () => {
    const stop = event({ hz: hz(1) });
    const opened = fold([raw(stop)]);
    const stored = opened.clusterPuts[0]?.stored;
    if (stored === undefined) throw new Error('expected the stop to be stored');
    const cleared = fold([raw(event({ type: 'RESUMED', hz: hz(1), seq: 2, t: td.t + 5_000 }))], {
      clusters: [stored],
      meta: opened.meta?.next ?? emptyMeta(),
    });
    const body = TileState.parse(JSON.parse(cleared.state?.payload ?? ''));
    expect(body.clusters).toEqual([]);
    expect(body.cleared).toEqual([stored.cluster.id]);
  });

  it('FR-SLF-03 an acknowledgement raises the warned count and the tile does not carry the device id', () => {
    const stop = event({ hz: hz(1) });
    const opened = fold([raw(stop)]);
    const stored = opened.clusterPuts[0]?.stored;
    if (stored === undefined || opened.meta === null)
      throw new Error('expected the stop to be stored');
    const follower = 'follower-1';
    const tile = fold(
      [
        raw({
          v: 1,
          ref: stored.cluster.id,
          home: HOME,
          et: td.t,
          rx: td.t + 400,
          play: td.t + 600,
          src: 'fast',
          dist: 556,
          spd: 22.2,
          vis: 150,
          lvl: 'RED',
          gh5: HOME,
          did: follower,
          sts: td.t + 1_000,
        }),
      ],
      { clusters: [stored], meta: { ...opened.meta.next, stored: true } },
    );
    const body = TileState.parse(JSON.parse(tile.state?.payload ?? ''));
    expect(body.clusters[0]?.warned).toBe(1);
    expect(tile.state?.payload).not.toContain(follower);
    const hashed = hashWarnedId('salt', follower);
    expect(hashed).toHaveLength(config.hazard.warnedByHashHexLen);
    expect(hashed).not.toBe(follower);
    expect(tile.metrics.find((point) => point.name === 'AlertLatencyMs')?.value).toBe(600);
  });

  it('FR-SOS-06 a roadless crash is stored and reported, and opens only once it has a road', () => {
    const crash = event({
      type: 'CRASH',
      hz: hz(1),
      road: null,
      flags: { ...td.flags, sim: true, manual: true },
    });
    const hidden = fold([raw(crash)]);
    expect(hidden.state).toBeNull();
    expect(hidden.clusterPuts).toHaveLength(1);
    expect(hidden.clusterPuts[0]?.stored.cluster.road).toBeNull();
    const reported = hidden.domain.filter((entry) => entry.DetailType === 'CrashReported');
    expect(reported).toHaveLength(1);
    expect(hidden.domain.some((entry) => entry.DetailType === 'ClusterOpened')).toBe(false);
    const detail = DomainCrashReported.parse(JSON.parse(reported[0]?.Detail ?? ''));
    expect(detail.roadName).toBeNull();
    expect(detail.pos.lat).toBe(td.pos.lat);
    expect(detail.hz).toBe(hz(1));

    const stored = hidden.clusterPuts[0]?.stored;
    if (stored === undefined) throw new Error('expected the crash to be stored');
    const adopted = fold(
      [
        raw(
          event({
            type: 'CRASH',
            hz: hz(1),
            seq: 2,
            t: td.t + 2_000,
            flags: { ...td.flags, sim: true, manual: true },
          }),
        ),
      ],
      { clusters: [stored], meta: emptyMeta() },
    );
    expect(adopted.state).not.toBeNull();
    const opened = adopted.domain.filter((entry) => entry.DetailType === 'ClusterOpened');
    expect(opened).toHaveLength(1);
    expect(DomainClusterOpened.parse(JSON.parse(opened[0]?.Detail ?? '')).kind).toBe('CRASH');
    expect(adopted.domain.some((entry) => entry.DetailType === 'CrashReported')).toBe(false);

    const adoptedStore = adopted.clusterPuts[0]?.stored;
    if (adoptedStore === undefined || adopted.meta === null)
      throw new Error('expected the opened cluster');
    const help = fold(
      [
        raw(
          event({
            type: 'SOS_HELP',
            hz: hz(1),
            seq: 3,
            t: td.t + 3_000,
            road: null,
            flags: { ...td.flags, sim: true },
          }),
        ),
      ],
      { clusters: [adoptedStore], meta: { ...adopted.meta.next, stored: true } },
    );
    const confirmed = help.domain.find((entry) => entry.DetailType === 'CrashConfirmed');
    expect(DomainCrashConfirmed.parse(JSON.parse(confirmed?.Detail ?? '')).reason).toBe('SOS_HELP');
  });

  it('FR-SOS-06 a crash inside a cluster that already has two devices confirms as SECOND_DEVICE', () => {
    const first = fold([raw(event({ type: 'STOPPED', hz: hz(1), did: 'device-1' }))]);
    const storedFirst = first.clusterPuts[0]?.stored;
    if (storedFirst === undefined || first.meta === null)
      throw new Error('expected the first stop');
    const second = fold(
      [
        raw(
          event({
            type: 'STOPPED',
            hz: hz(2),
            did: 'device-2',
            t: td.t + 100,
            road: { ...td.road, s: td.road.s - 15 },
          }),
        ),
      ],
      { clusters: [storedFirst], meta: { ...first.meta.next, stored: true } },
    );
    expect(second.domain.some((entry) => entry.DetailType === 'CrashConfirmed')).toBe(false);
    const storedSecond = second.clusterPuts[0]?.stored;
    if (storedSecond === undefined || second.meta === null) {
      throw new Error('expected the two-device cluster');
    }
    expect(Object.keys(storedSecond.cluster.members)).toHaveLength(2);

    const upgraded = fold(
      [
        raw(
          event({
            type: 'CRASH',
            hz: hz(1),
            did: 'device-1',
            seq: 2,
            t: td.t + 200,
            flags: { ...td.flags, sim: true, manual: true },
          }),
        ),
      ],
      { clusters: [storedSecond], meta: { ...second.meta.next, stored: true } },
    );
    const confirmed = upgraded.domain.find((entry) => entry.DetailType === 'CrashConfirmed');
    expect(DomainCrashConfirmed.parse(JSON.parse(confirmed?.Detail ?? '')).reason).toBe(
      'SECOND_DEVICE',
    );
  });

  it('FR-SOS-06 a fog cluster of three devices forms one pileup, and a replay does not form another', () => {
    const records = [0, 1, 2].map((index) =>
      raw(
        event({
          hz: hz(index + 1),
          did: `device-${index}`,
          t: td.t + index,
          road: { ...td.road, s: index * 10 },
          flags: { ...td.flags, sim: true, fog: true },
        }),
      ),
    );
    const tile = fold(records);
    expect(tile.clusterPuts).toHaveLength(1);
    const pileups = tile.domain.filter(
      (entry: DomainPutEventsEntry) => entry.DetailType === 'PileupForming',
    );
    expect(pileups).toHaveLength(1);
    expect(DomainPileupForming.parse(JSON.parse(pileups[0]?.Detail ?? '')).members).toBe(3);
    const stored = tile.clusterPuts[0]?.stored;
    if (stored === undefined || tile.meta === null) throw new Error('expected the pileup cluster');
    const again = fold(
      [raw(event({ type: 'HEARTBEAT', hz: hz(3), did: 'device-2', seq: 2, t: td.t + 30 }))],
      { clusters: [stored], meta: { ...tile.meta.next, stored: true } },
    );
    expect(again.domain.some((entry) => entry.DetailType === 'PileupForming')).toBe(false);
    expect(again.domain.some((entry) => entry.DetailType === 'ClusterOpened')).toBe(false);
  });

  it('FR-TRU-03 the next tile event expires an untouched cluster and emits ClusterEnded', () => {
    const opened = fold([
      raw(
        event({
          type: 'HARD_BRAKE',
          hz: hz(1),
          decel: 4,
        }),
      ),
    ]);
    const stored = opened.clusterPuts[0]?.stored;
    if (stored === undefined || opened.meta === null) throw new Error('expected the brake cluster');
    const later = stored.cluster.expires + 1;
    const next = fold(
      [
        raw(
          event({
            type: 'HARD_BRAKE',
            hz: hz(2),
            did: 'device-2',
            t: later,
            sts: later + 1_000,
            decel: 4,
            road: { ...td.road, s: td.road.s + 400 },
          }),
        ),
      ],
      { clusters: [stored], meta: { ...opened.meta.next, stored: true } },
      {},
      later,
    );
    expect(next.clusterPuts.some((put) => put.stored.cluster.state === 'EXPIRED')).toBe(true);
    expect(next.domain.some((entry) => entry.DetailType === 'ClusterEnded')).toBe(true);
    const state = TileState.parse(JSON.parse(next.state?.payload ?? ''));
    expect(state.clusters.some((cluster) => cluster.id === stored.cluster.id)).toBe(false);
    expect(state.cleared).toContain(stored.cluster.id);
  });

  it('FR-RLY-03 a Kinesis batch decodes from base64 and the handler environment is explicit', () => {
    const body = event({ hz: hz(1) });
    const decoded = kinesisRecords({
      Records: [
        {
          kinesis: {
            data: Buffer.from(JSON.stringify(body)).toString('base64'),
            partitionKey: HOME,
          },
        },
      ],
    });
    expect(JSON.parse(decoded[0]?.json ?? '')).toMatchObject({ type: 'STOPPED', home: HOME });
    expect(() => readEnv({})).toThrow(/missing KOHRA_STAGE/);
    expect(
      readEnv({
        KOHRA_STAGE: 'dev',
        KOHRA_TEST_AREAS: 'true',
        KOHRA_SIMULATION: 'false',
        KOHRA_HASH_SALT: 'stack/id',
        KOHRA_HAZARDS_TABLE: 'kohra-hazards-dev',
        KOHRA_DEVICES_TABLE: 'kohra-devices-dev',
        KOHRA_BUS_NAME: 'kohra-bus-dev',
        AWS_REGION: 'ap-south-1',
      }).flags.simulation,
    ).toBe(false);
    expect(stateOf([raw(body)]).clusters[0]?.kind).toBe('STOPPED');
  });
});
