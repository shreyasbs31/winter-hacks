import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { DomainClusterOpened, TileCluster, config, type RoadDir } from '../contracts';
import { kmhToMs } from '../physics';
import { levelOf, type PlaceBeacon, type PlaceQueueMember } from '../severity';
import {
  applyBatch,
  applyEvent,
  beaconExpiry,
  memberHzs,
  publishable,
  queueExpiry,
  settle,
  type BeaconMember,
  type ClusterInput,
  type Clusters,
  type PublishableCluster,
} from './index';
import { SEC, SEED, T0, WAY, ack, beacon, hzOf, queue, team, type At } from './test-fixtures';

const BEACON_DEVICES = 5;
const QUEUE_DEVICES = 4;
const TEAMS = 2;

const at: fc.Arbitrary<At> = fc.record({
  s: fc.integer({ min: 0, max: 800 }),
  way: fc.constantFrom(WAY, WAY, WAY + 1),
  dir: fc.constantFrom<RoadDir>(1, 1, 1, -1),
  layer: fc.constantFrom(0, 0, 0, 1),
});

const speed = fc.double({ min: 0, max: 12, noNaN: true });

type Step =
  | {
      readonly k: 'beacon';
      readonly dev: number;
      readonly type:
        'HARD_BRAKE' | 'STOPPED' | 'CRASH' | 'HEARTBEAT' | 'RESUMED' | 'SOS_OK' | 'SOS_HELP';
      readonly at: At;
      readonly gradual: boolean;
      readonly fog: boolean;
      readonly spd: number;
      readonly ref: number | null;
      readonly noRoad: boolean;
    }
  | {
      readonly k: 'queue';
      readonly dev: number;
      readonly type: 'QUEUE_JOIN' | 'QUEUE_POS';
      readonly at: At;
      readonly spd: number;
      readonly ref: number;
      readonly byCluster: boolean;
      readonly fog: boolean;
    }
  | {
      readonly k: 'team';
      readonly id: number;
      readonly on: boolean;
      readonly at: At;
      readonly untilMin: number | null;
    }
  | { readonly k: 'ack'; readonly ref: number; readonly warned: number };

const step: fc.Arbitrary<Step> = fc.oneof(
  {
    weight: 5,
    arbitrary: fc.record({
      k: fc.constant('beacon' as const),
      dev: fc.integer({ min: 0, max: BEACON_DEVICES - 1 }),
      type: fc.constantFrom(
        'HARD_BRAKE' as const,
        'STOPPED' as const,
        'STOPPED' as const,
        'CRASH' as const,
        'HEARTBEAT' as const,
        'HEARTBEAT' as const,
        'RESUMED' as const,
        'SOS_OK' as const,
        'SOS_HELP' as const,
      ),
      at,
      gradual: fc.boolean(),
      fog: fc.boolean(),
      spd: speed,
      ref: fc.option(fc.integer({ min: 0, max: BEACON_DEVICES - 1 })),
      noRoad: fc.boolean(),
    }),
  },
  {
    weight: 4,
    arbitrary: fc.record({
      k: fc.constant('queue' as const),
      dev: fc.integer({ min: 0, max: QUEUE_DEVICES - 1 }),
      type: fc.constantFrom('QUEUE_JOIN' as const, 'QUEUE_POS' as const),
      at,
      spd: speed,
      ref: fc.integer({ min: 0, max: BEACON_DEVICES - 1 }),
      byCluster: fc.boolean(),
      fog: fc.boolean(),
    }),
  },
  {
    weight: 1,
    arbitrary: fc.record({
      k: fc.constant('team' as const),
      id: fc.integer({ min: 0, max: TEAMS - 1 }),
      on: fc.boolean(),
      at,
      untilMin: fc.option(fc.integer({ min: 1, max: 180 })),
    }),
  },
  {
    weight: 1,
    arbitrary: fc.record({
      k: fc.constant('ack' as const),
      ref: fc.integer({ min: 0, max: BEACON_DEVICES - 1 }),
      warned: fc.integer({ min: 0, max: 5 }),
    }),
  },
);

interface Batch {
  readonly inputs: ClusterInput[];
  readonly now: number;
}

const batches = fc.array(
  fc.record({
    steps: fc.array(fc.tuple(step, fc.integer({ min: 0, max: 40 })), { maxLength: 12 }),
    waitS: fc.integer({ min: 0, max: 900 }),
  }),
  { minLength: 1, maxLength: 6 },
);

/**
 * Turns generated steps into events as phones would send them: per-device `seq`, a new `hz` after RESUMED.
 * Events may arrive late; the service clock (`now`) never runs backwards.
 */
function materialize(
  raw: readonly { steps: readonly (readonly [Step, number])[]; waitS: number }[],
): Batch[] {
  const generation = Array.from({ length: BEACON_DEVICES }, () => 0);
  const seq = Array.from({ length: BEACON_DEVICES }, () => 0);
  const hzFor = (dev: number): string => hzOf(dev * 100 + (generation[dev] ?? 0));
  let t = T0;
  let clock = T0;
  return raw.map(({ steps, waitS }) => {
    const inputs: ClusterInput[] = steps.map(([s, dtS]) => {
      t += dtS * SEC;
      switch (s.k) {
        case 'beacon': {
          const e = beacon(s.type, {
            did: `b${s.dev}`,
            hz: hzFor(s.dev),
            seq: seq[s.dev] ?? 0,
            t,
            ...s.at,
            gradual: s.gradual,
            fog: s.fog,
            spd: s.spd,
            ref: s.ref === null ? null : `C-${hzFor(s.ref)}`,
            noRoad: s.type === 'CRASH' && s.noRoad,
          });
          seq[s.dev] = (seq[s.dev] ?? 0) + 1;
          if (s.type === 'RESUMED') {
            generation[s.dev] = (generation[s.dev] ?? 0) + 1;
            seq[s.dev] = 0;
          }
          return e;
        }
        case 'queue':
          return queue(s.type, {
            did: `q${s.dev}`,
            t,
            ...s.at,
            spd: s.spd,
            ref: s.byCluster ? `C-${hzFor(s.ref)}` : hzFor(s.ref),
            fog: s.fog,
          });
        case 'team':
          return team(s.on ? 'TEAM_ON' : 'TEAM_OFF', {
            id: hzOf(900 + s.id),
            t,
            ...s.at,
            until: s.on && s.untilMin !== null ? t + s.untilMin * 60 * SEC : null,
          });
        case 'ack':
          return ack(`C-${hzFor(s.ref)}`, `w${s.warned}`);
      }
    });
    clock = Math.max(clock, t + waitS * SEC);
    return { inputs, now: clock };
  });
}

const settleAll = (clusters: Clusters, now: number): Clusters =>
  Object.fromEntries(Object.entries(clusters).map(([id, c]) => [id, settle(c, now)]));

const RUNS = { seed: SEED, numRuns: 400 };

describe('cluster property invariants (TD 21)', () => {
  it('FR-RLY-05 TD 21 invariant 6: applying the same event twice equals applying it once', async () => {
    await fc.assert(
      fc.property(batches, (raw) => {
        let state: Clusters = {};
        for (const { inputs, now } of materialize(raw)) {
          for (const e of inputs) {
            const once = applyEvent(state, e);
            expect(applyEvent(once, e)).toEqual(once);
            state = once;
          }
          state = settleAll(state, now);
        }
      }),
      RUNS,
    );
  });

  it('FR-RLY-05 TD 21 invariant 6: replaying a whole batch changes nothing', async () => {
    await fc.assert(
      fc.property(batches, (raw) => {
        let state: Clusters = {};
        for (const { inputs, now } of materialize(raw)) {
          state = applyBatch(state, inputs, now);
          expect(applyBatch(state, inputs, now)).toEqual(state);
        }
      }),
      RUNS,
    );
  });

  it('FR-RLY-05 TD 21 invariant 7: a beacon event whose seq is not higher than the stored one changes nothing', async () => {
    const stale = fc.record({
      type: fc.constantFrom(
        'HARD_BRAKE' as const,
        'STOPPED' as const,
        'CRASH' as const,
        'HEARTBEAT' as const,
        'RESUMED' as const,
        'SOS_OK' as const,
        'SOS_HELP' as const,
      ),
      back: fc.nat({ max: 3 }),
      at,
      gradual: fc.boolean(),
      fog: fc.boolean(),
      ref: fc.boolean(),
      dtS: fc.integer({ min: -60, max: 600 }),
    });
    await fc.assert(
      fc.property(batches, stale, (raw, x) => {
        let state: Clusters = {};
        for (const { inputs, now } of materialize(raw)) {
          state = applyBatch(state, inputs, now);
          for (const c of Object.values(state)) {
            if (c.state !== 'ACTIVE') continue;
            for (const [did, m] of Object.entries(c.members)) {
              if (m.role !== 'BEACON') continue;
              const b: BeaconMember = m;
              const e = beacon(x.type, {
                did,
                hz: b.hz,
                seq: Math.max(0, b.seq - x.back),
                t: b.last + x.dtS * SEC,
                ...x.at,
                gradual: x.gradual,
                fog: x.fog,
                ref: x.ref ? c.id : null,
              });
              expect(applyEvent(state, e)).toEqual(state);
            }
          }
        }
      }),
      RUNS,
    );
  });

  it('FR-QUE-02 a publishable cluster is a valid TileState entry and ClusterOpened, and stays publishable', async () => {
    const tile = (c: PublishableCluster): TileCluster =>
      TileCluster.parse({
        id: c.id,
        lvl: c.lvl,
        kind: c.kind,
        state: c.state,
        road: { way: c.road.way, dir: c.road.dir, layer: c.road.layer, cls: c.road.cls },
        head: c.head,
        tail: c.tail,
        qlen: c.qlen,
        members: Object.keys(c.members).length,
        warned: c.warnedBy.length,
        hzs: memberHzs(c),
        since: c.since,
        updated: c.updated,
        expires: c.expires,
      });
    await fc.assert(
      fc.property(batches, (raw) => {
        let state: Clusters = {};
        for (const { inputs, now } of materialize(raw)) {
          const before = state;
          state = applyBatch(state, inputs, now);
          for (const c of Object.values(state)) {
            const was = before[c.id];
            if (was && publishable(was)) expect(publishable(c)).toBe(true);
            if (publishable(c)) {
              tile(c);
              DomainClusterOpened.parse({
                v: 1,
                clusterId: c.id,
                home: 'tsyz8',
                at: now,
                kind: c.kind,
                lvl: c.lvl,
                pos: { lat: c.head.lat, lon: c.head.lon },
                road: { ...tile(c).road, name: c.road.name },
                fog: c.fog,
              });
              continue;
            }
            if (c.road === null) {
              expect(Object.values(c.members).every((m) => m.road === null)).toBe(true);
            }
            if (c.state === 'ACTIVE' && c.head === null) {
              const liveWithRoad = Object.values(c.members).some(
                (m) => m.role !== 'QUEUE' && m.road !== null && now <= m.expires,
              );
              expect(liveWithRoad).toBe(false);
            }
          }
        }
      }),
      RUNS,
    );
  });

  it('FR-QUE-01 TD 21 invariant 8: the tail is never ahead of the head, across way splits too', async () => {
    await fc.assert(
      fc.property(batches, (raw) => {
        let state: Clusters = {};
        for (const { inputs, now } of materialize(raw)) {
          state = applyBatch(state, inputs, now);
          for (const c of Object.values(state)) {
            const { head, tail } = c;
            if (head === null || tail === null) continue;
            expect(c.qlen).toBeGreaterThanOrEqual(0);
            if (head.way === tail.way && head.dir === tail.dir) {
              expect(tail.s).toBeLessThanOrEqual(head.s);
              expect(c.qlen).toBeCloseTo(head.s - tail.s, 9);
            }
          }
        }
      }),
      RUNS,
    );
  });

  it('FR-RLY-04, EC-05 TD 21 invariant 13: a cluster whose only beacon is one gradual STOPPED, with no other device, is never above Amber', async () => {
    const own = fc.record({
      type: fc.constantFrom(
        'STOPPED' as const,
        'HEARTBEAT' as const,
        'QUEUE_JOIN' as const,
        'QUEUE_POS' as const,
      ),
      ds: fc.integer({ min: -50, max: 50 }),
      spd: speed,
      dtS: fc.integer({ min: 0, max: 120 }),
      batchEnds: fc.boolean(),
    });
    await fc.assert(
      fc.property(
        fc.array(own, { maxLength: 20 }),
        fc.integer({ min: 0, max: 900 }),
        (steps, waitS) => {
          let t = T0;
          let seq = 1;
          let batch: ClusterInput[] = [
            beacon('STOPPED', { did: 'b0', hz: hzOf(0), seq: 0, t, s: 1000, gradual: true }),
          ];
          const all = [...batch];
          let state: Clusters = {};
          const check = (clusters: Clusters): void => {
            for (const c of Object.values(clusters)) {
              expect(c.lvl === null || c.lvl === 'AMBER').toBe(true);
            }
          };
          for (const st of steps) {
            t += st.dtS * SEC;
            const e =
              st.type === 'QUEUE_JOIN' || st.type === 'QUEUE_POS'
                ? queue(st.type, { did: 'b0', t, s: 1000 + st.ds, spd: st.spd, ref: hzOf(0) })
                : beacon(st.type, {
                    did: 'b0',
                    hz: hzOf(0),
                    seq: seq++,
                    t,
                    s: 1000,
                    gradual: true,
                  });
            batch.push(e);
            all.push(e);
            if (st.batchEnds) {
              state = applyBatch(state, batch, t);
              check(state);
              batch = [];
            }
          }
          check(applyBatch(state, batch, t + waitS * SEC));
          check(applyBatch({}, all, t + waitS * SEC));
        },
      ),
      RUNS,
    );
  });

  it('FR-RLY-04 TD 21 invariant 12: the Hazard Service and the phone compute the same level for the same events', async () => {
    const OPENER = 'b0';
    const action = fc.oneof(
      fc.record({
        k: fc.constant('beacon' as const),
        dev: fc.integer({ min: 0, max: 3 }),
        type: fc.constantFrom(
          'HARD_BRAKE' as const,
          'STOPPED' as const,
          'CRASH' as const,
          'HEARTBEAT' as const,
          'RESUMED' as const,
        ),
        ds: fc.integer({ min: 0, max: 70 }),
        gradual: fc.boolean(),
        dtS: fc.integer({ min: 1, max: 120 }),
      }),
      fc.record({
        k: fc.constant('queue' as const),
        dev: fc.integer({ min: 0, max: 2 }),
        type: fc.constantFrom('QUEUE_JOIN' as const, 'QUEUE_POS' as const),
        ds: fc.integer({ min: 0, max: 70 }),
        spd: fc.double({ min: 0, max: 10, noNaN: true }),
        dtS: fc.integer({ min: 1, max: 120 }),
      }),
    );
    await fc.assert(
      fc.property(
        fc.constantFrom('HARD_BRAKE' as const, 'STOPPED' as const, 'CRASH' as const),
        fc.boolean(),
        fc.array(action, { maxLength: 25 }),
        fc.integer({ min: 0, max: 2400 }),
        (openerType, openerGradual, actions, waitS) => {
          const ref = `C-${hzOf(0)}`;
          const inputs: ClusterInput[] = [
            beacon(openerType, {
              did: OPENER,
              hz: hzOf(0),
              seq: 0,
              t: T0,
              s: 1000,
              gradual: openerGradual,
            }),
          ];
          const phoneBeacons = new Map<string, PlaceBeacon | null>([
            [
              OPENER,
              {
                device: hzOf(0),
                kind: openerType,
                gradual: openerGradual,
                expires: beaconExpiry(openerType, T0, null),
              },
            ],
          ]);
          const phoneQueue = new Map<string, PlaceQueueMember | null>();
          const seq = new Map<string, number>([[OPENER, 1]]);
          let t = T0;
          for (const a of actions) {
            t += a.dtS * SEC;
            if (a.k === 'queue') {
              const did = `q${a.dev}`;
              inputs.push(queue(a.type, { did, t, s: 1000 - a.ds, spd: a.spd, ref }));
              const leaves = a.type === 'QUEUE_POS' && a.spd >= kmhToMs(config.queue.speedKmh);
              if (leaves) phoneQueue.set(did, null);
              else phoneQueue.set(did, { device: did, spd: a.spd, expires: queueExpiry(t) });
              continue;
            }
            const did = `b${a.dev}`;
            const held = phoneBeacons.get(did);
            const started = held !== undefined;
            const opens = a.type !== 'HEARTBEAT' && a.type !== 'RESUMED';
            if (held === null || (!started && !opens)) continue;
            const n = seq.get(did) ?? 0;
            seq.set(did, n + 1);
            inputs.push(
              beacon(a.type, {
                did,
                hz: hzOf(a.dev),
                seq: n,
                t,
                s: 1000 + a.ds,
                gradual: a.gradual,
              }),
            );
            if (a.type === 'RESUMED') phoneBeacons.set(did, null);
            else if (a.type === 'HEARTBEAT') {
              if (held)
                phoneBeacons.set(did, { ...held, expires: beaconExpiry(held.kind, t, null) });
            } else
              phoneBeacons.set(did, {
                device: hzOf(a.dev),
                kind: a.type,
                gradual: a.gradual,
                expires: beaconExpiry(a.type, t, null),
              });
          }
          const now = t + waitS * SEC;
          const clusters = applyBatch({}, inputs, now);
          const ids = Object.keys(clusters);
          expect(ids).toEqual([ref]);
          const c = clusters[ref];
          if (!c) throw new Error('no cluster');

          const phone = levelOf(
            {
              beacons: [...phoneBeacons.values()].filter((b): b is PlaceBeacon => b !== null),
              queue: [...phoneQueue.values()].filter((q): q is PlaceQueueMember => q !== null),
            },
            now,
          );
          if (phone === null) expect(c.state).not.toBe('ACTIVE');
          else
            expect({ state: c.state, lvl: c.lvl, kind: c.kind }).toEqual({
              state: 'ACTIVE',
              ...phone,
            });
        },
      ),
      { seed: SEED, numRuns: 1000 },
    );
  });
});
