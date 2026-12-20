import { describe, expect, it } from 'vitest';
import { config } from '../contracts';
import { kmhToMs } from '../physics';
import {
  applyBatch,
  applyEvent,
  haversineM,
  listedAsCleared,
  memberHzs,
  publishable,
  settle,
  type Cluster,
  type ClusterInput,
  type Clusters,
} from './index';
import { SEC, T0, WAY, ack, beacon, hzOf, queue, team } from './test-fixtures';

const SLOW = kmhToMs(config.queue.speedKmh) - 0.5;
const FAST = kmhToMs(config.queue.speedKmh);
const MIN = 60 * SEC;

const run = (inputs: readonly ClusterInput[], now: number, start: Clusters = {}): Clusters =>
  applyBatch(start, inputs, now);

function only(clusters: Clusters): Cluster {
  const list = Object.values(clusters);
  expect(list).toHaveLength(1);
  const [c] = list;
  if (!c) throw new Error('no cluster');
  return c;
}

function byId(clusters: Clusters, id: string): Cluster {
  const c = clusters[id];
  if (!c) throw new Error(`no cluster ${id}`);
  return c;
}

const stopped = (n: number, s: number, t = T0, more: Partial<Parameters<typeof beacon>[1]> = {}) =>
  beacon('STOPPED', { did: `d${n}`, hz: hzOf(n), seq: 0, t, s, ...more });

describe('cluster merging (TD 10.2)', () => {
  it('FR-RLY-05 five stopped beacons within 150 m make one cluster', () => {
    const events = [1000, 1030, 1060, 1100, 1150].map((s, i) => stopped(i, s, T0 + i * SEC));
    const c = only(run(events, T0 + 5 * SEC));
    expect(c.id).toBe(`C-${hzOf(0)}`);
    expect(Object.keys(c.members)).toHaveLength(5);
    expect(c.hzs).toEqual([0, 1, 2, 3, 4].map(hzOf));
    expect(c.lvl).toBe('RED');

    let state: Clusters = {};
    events.forEach((e, i) => (state = run([e], T0 + i * SEC, state)));
    expect(Object.keys(state)).toHaveLength(1);
  });

  it('FR-RLY-05 another way, direction or layer, or more than 150 m away, is another place', () => {
    const base = stopped(0, 1000);
    expect(Object.keys(run([base, stopped(1, 1151)], T0))).toHaveLength(2);
    expect(Object.keys(run([base, stopped(1, 1000, T0, { dir: -1 })], T0))).toHaveLength(2);
    expect(Object.keys(run([base, stopped(1, 1000, T0, { layer: 1 })], T0))).toHaveLength(2);
    expect(Object.keys(run([base, stopped(1, 1000, T0, { way: WAY + 1 })], T0))).toHaveLength(2);
  });

  it('FR-RLY-05 a beacon joins the cluster its ref names, even on another way', () => {
    const c = only(
      run([stopped(0, 1000), stopped(1, 20, T0, { way: WAY + 1, ref: `C-${hzOf(0)}` })], T0),
    );
    expect(Object.keys(c.members).sort()).toEqual(['d0', 'd1']);
  });

  it('FR-RLY-05, EC-07 two phones in one vehicle fall in one place', () => {
    const c = only(
      run(
        [stopped(0, 1000), beacon('STOPPED', { did: 'd1', hz: hzOf(1), seq: 0, t: T0, s: 1002 })],
        T0,
      ),
    );
    expect(Object.keys(c.members)).toHaveLength(2);
  });

  it('FR-RLY-05, EC-23 a crash and an emergency team at one place are one place at Red+', () => {
    const crash = beacon('CRASH', { did: 'd0', hz: hzOf(0), seq: 0, t: T0, s: 1000 });
    const c = only(run([crash, team('TEAM_ON', { id: hzOf(900), t: T0, s: 1050 })], T0));
    expect(c.lvl).toBe('RED_PLUS');
    expect(c.kind).toBe('CRASH');
    expect(c.hzs).toEqual([hzOf(0), hzOf(900)]);
  });

  it('FR-RLY-05 a crash with no matched road joins by ref, else opens a cluster with no head (Q49)', () => {
    const crash = (ref: string | null) =>
      beacon('CRASH', { did: 'd9', hz: hzOf(9), seq: 0, t: T0, s: 0, noRoad: true, ref });
    const joined = only(run([stopped(0, 1000), crash(`C-${hzOf(0)}`)], T0));
    expect(joined).toMatchObject({ lvl: 'RED_PLUS', kind: 'CRASH', head: { s: 1000 } });
    expect(joined.members.d9).toMatchObject({ kind: 'CRASH', road: null });

    const alone = only(run([crash(null)], T0));
    expect(alone).toMatchObject({ road: null, head: null, tail: null, qlen: 0 });
    expect(alone).toMatchObject({ state: 'ACTIVE', lvl: 'RED_PLUS', kind: 'CRASH' });
  });

  it('FR-SOS-06 a crash with no road and nothing joined is kept for its incident but not published', () => {
    const crash = beacon('CRASH', { did: 'd9', hz: hzOf(9), seq: 0, t: T0, s: 0, noRoad: true });
    const c = only(run([crash], T0));
    expect(publishable(c)).toBe(false);
    expect(c.expires).toBe(T0 + config.ttl.crashS * SEC);

    const help = beacon('SOS_HELP', { did: 'd9', hz: hzOf(9), seq: 1, t: T0 + SEC, s: 0 });
    const helped = only(applyEvent({ [c.id]: c }, help));
    expect(helped.members.d9?.sos).toBe('HELP');

    const end = T0 + config.ttl.crashS * SEC + 1;
    const ended = settle(helped, end);
    expect(ended.state).toBe('EXPIRED');
    expect(listedAsCleared(ended, end)).toBe(true);
    expect(publishable(ended)).toBe(false);
  });

  it('FR-RLY-05, FR-QUE-01 a crash with no road takes the road of the first vehicle queuing behind it', () => {
    const crash = beacon('CRASH', { did: 'd9', hz: hzOf(9), seq: 0, t: T0, s: 0, noRoad: true });
    const behind = queue('QUEUE_JOIN', { did: 'q1', t: T0 + SEC, s: 800, spd: SLOW, ref: hzOf(9) });
    const further = queue('QUEUE_JOIN', {
      did: 'q2',
      t: T0 + SEC,
      s: 650,
      spd: SLOW,
      ref: hzOf(9),
    });
    const c = only(run([crash, behind, further], T0 + SEC));
    expect(c.road).toMatchObject({ way: WAY, dir: 1, layer: 0 });
    expect(c).toMatchObject({ lvl: 'RED_PLUS', kind: 'CRASH', qlen: 150 });
    expect(c.head).toMatchObject({ s: 800 });
    expect(c.tail).toMatchObject({ s: 650 });
    expect(publishable(c)).toBe(true);

    const nearby = stopped(1, 900, T0 + 2 * SEC);
    expect(Object.keys(run([nearby], T0 + 2 * SEC, { [c.id]: c }))).toEqual([c.id]);
  });

  it('FR-RLY-05 a crash with no road takes the road of a beacon that names it by ref', () => {
    const crash = beacon('CRASH', { did: 'd9', hz: hzOf(9), seq: 0, t: T0, s: 0, noRoad: true });
    const named = stopped(1, 1200, T0 + SEC, { ref: `C-${hzOf(9)}` });
    const c = only(run([crash, named], T0 + SEC));
    expect(c.road).toMatchObject({ way: WAY, dir: 1 });
    expect(c.head).toMatchObject({ s: 1200 });
    expect(c).toMatchObject({ lvl: 'RED_PLUS', kind: 'CRASH' });
    expect(publishable(c)).toBe(true);

    const resent = beacon('CRASH', { did: 'd9', hz: hzOf(9), seq: 1, t: T0 + SEC, s: 500 });
    const own = only(run([crash, resent], T0 + SEC));
    expect(own.id).toBe(`C-${hzOf(9)}`);
    expect(own.head).toMatchObject({ s: 500 });
    expect(publishable(own)).toBe(true);
  });

  it('FR-RLY-05 an upgrade from HARD_BRAKE to STOPPED keeps one beacon', () => {
    const hb = beacon('HARD_BRAKE', { did: 'd0', hz: hzOf(0), seq: 0, t: T0, s: 1000, spd: 15 });
    const c = only(run([hb, stopped(0, 1040, T0 + 10 * SEC, { seq: 1 })], T0 + 10 * SEC));
    expect(c.members.d0).toMatchObject({ role: 'BEACON', kind: 'STOPPED', seq: 1 });
    expect(c.lvl).toBe('RED');
  });

  it('FR-RLY-05 a queue event joins by cluster id, by a listed hazard id, or the nearest cluster ahead within 1.5 km', () => {
    const open = run([stopped(0, 2000)], T0);
    const id = `C-${hzOf(0)}`;
    const join = (s: number, ref: string, dir: 1 | -1 = 1) =>
      Object.keys(
        byId(run([queue('QUEUE_JOIN', { did: 'q', t: T0, s, spd: SLOW, ref, dir })], T0, open), id)
          .members,
      );
    expect(join(1990, id)).toContain('q');
    expect(join(1990, hzOf(0))).toContain('q');
    expect(join(2000 - config.hazard.queueClusterSearchM, hzOf(77))).toContain('q');
    expect(join(2000 - config.hazard.queueClusterSearchM - 1, hzOf(77))).not.toContain('q');
    expect(join(2100, hzOf(77))).not.toContain('q');
    expect(join(1990, hzOf(77), -1)).not.toContain('q');
  });
});

describe('head and tail (TD 10.3, Q9)', () => {
  it('FR-QUE-01 head is the frontmost live beacon; tail the rearmost slow member heard within 60 s', () => {
    const t1 = T0 + 61 * SEC;
    const ref = `C-${hzOf(0)}`;
    const c = only(
      run(
        [
          stopped(0, 2000, t1),
          stopped(1, 1950, t1),
          queue('QUEUE_JOIN', { did: 'q-old', t: T0, s: 1500, spd: SLOW, ref }),
          queue('QUEUE_JOIN', { did: 'q1', t: t1, s: 1800, spd: SLOW, ref }),
          queue('QUEUE_JOIN', { did: 'q2', t: t1, s: 1700, spd: SLOW, ref }),
          queue('QUEUE_JOIN', { did: 'q-fast', t: t1, s: 1600, spd: FAST, ref }),
        ],
        t1,
      ),
    );
    expect(c.head).toMatchObject({ way: WAY, dir: 1, layer: 0, s: 2000 });
    expect(c.tail).toMatchObject({ way: WAY, dir: 1, layer: 0, s: 1700 });
    expect(c.qlen).toBe(300);
  });

  it('FR-QUE-01 a member ahead of the head is never the tail; with none behind, the tail is the head', () => {
    const ref = `C-${hzOf(0)}`;
    const c = only(
      run(
        [stopped(0, 2000), queue('QUEUE_JOIN', { did: 'q1', t: T0, s: 2100, spd: SLOW, ref })],
        T0,
      ),
    );
    expect(c.tail).toEqual(c.head);
    expect(c.qlen).toBe(0);
  });

  it('FR-QUE-01 a queue running back past a way split is measured in a straight line (Q9)', () => {
    const ref = `C-${hzOf(0)}`;
    const c = only(
      run(
        [
          stopped(0, 1000),
          queue('QUEUE_JOIN', { did: 'same-way', t: T0, s: 950, spd: SLOW, ref }),
          queue('QUEUE_JOIN', { did: 'other-way', t: T0, s: 500, way: WAY + 1, spd: SLOW, ref }),
        ],
        T0,
      ),
    );
    if (!c.head || !c.tail) throw new Error('no head or tail');
    expect(c.tail.way).toBe(WAY + 1);
    expect(c.qlen).toBeCloseTo(haversineM(c.head, c.tail), 6);
    expect(c.qlen).toBeGreaterThan(50);
  });

  it('FR-QUE-01 a beacon on another way is head only when none on the cluster way is live, nearest the previous head', () => {
    const ref = `C-${hzOf(0)}`;
    const opened = run(
      [
        stopped(0, 1000),
        stopped(1, 1010, T0, { way: WAY + 1, ref }),
        stopped(2, 1500, T0, { way: WAY + 2, ref }),
      ],
      T0,
    );
    expect(only(opened).head).toMatchObject({ way: WAY, s: 1000 });
    const resumed = beacon('RESUMED', { did: 'd0', hz: hzOf(0), seq: 1, t: T0 + SEC, s: 1000 });
    expect(only(run([resumed], T0 + SEC, opened)).head).toMatchObject({ way: WAY + 1, s: 1010 });
  });

  it('FR-QUE-01 with no live beacon the head is the slow queue member nearest the previous head', () => {
    const ref = `C-${hzOf(0)}`;
    const opened = run(
      [
        stopped(0, 1000),
        queue('QUEUE_JOIN', { did: 'q1', t: T0, s: 900, spd: SLOW, ref }),
        queue('QUEUE_JOIN', { did: 'q2', t: T0, s: 700, spd: SLOW, ref }),
      ],
      T0,
    );
    const resumed = beacon('RESUMED', { did: 'd0', hz: hzOf(0), seq: 1, t: T0 + SEC, s: 1000 });
    const c = only(run([resumed], T0 + SEC, opened));
    expect(c.head).toMatchObject({ s: 900 });
    expect(c.tail).toMatchObject({ s: 700 });
    expect(c.qlen).toBe(200);
  });
});

describe('lifecycle and expiry (TD 10.3, 10.4)', () => {
  it('FR-TRU-03 a hard-brake-only cluster expires ttl.amberS after its last event', () => {
    const hb = (seq: number, t: number) =>
      beacon('HARD_BRAKE', { did: 'd0', hz: hzOf(0), seq, t, s: 1000, spd: 15 });
    const c = only(run([hb(0, T0)], T0));
    const end = T0 + config.ttl.amberS * SEC;
    expect(settle(c, end)).toMatchObject({ state: 'ACTIVE', lvl: 'AMBER', kind: 'HARD_BRAKE' });
    expect(settle(c, end + 1)).toMatchObject({ state: 'EXPIRED', updated: end + 1 });

    const later = only(run([hb(1, T0 + 30 * SEC)], T0 + 30 * SEC, { [c.id]: c }));
    expect(settle(later, end + 1).state).toBe('ACTIVE');
    expect(settle(later, end + 30 * SEC + 1).state).toBe('EXPIRED');
  });

  it('FR-TRU-03 the next tile event expires an untouched cluster whose expires has passed', () => {
    const opened = run(
      [beacon('HARD_BRAKE', { did: 'd0', hz: hzOf(0), seq: 0, t: T0, s: 1000, spd: 15 })],
      T0,
    );
    const cluster = only(opened);
    const later = T0 + config.ttl.amberS * SEC + 1;
    const other = beacon('HARD_BRAKE', {
      did: 'd1',
      hz: hzOf(1),
      seq: 0,
      t: later,
      s: 4000,
      spd: 15,
    });
    const next = run([other], later, opened);
    expect(next[cluster.id]?.state).toBe('EXPIRED');
    expect(next[`C-${hzOf(1)}`]?.state).toBe('ACTIVE');
    expect(run([other], later, next)).toEqual(next);
  });

  it('FR-TRU-03, FR-DET-05, EC-16 a stopped beacon expires ttl.redS after its last heartbeat', () => {
    const hbT = T0 + 20 * SEC;
    const heartbeat = beacon('HEARTBEAT', { did: 'd0', hz: hzOf(0), seq: 1, t: hbT, s: 1000 });
    const c = only(run([stopped(0, 1000), heartbeat], hbT));
    const end = hbT + config.ttl.redS * SEC;
    expect(c.expires).toBe(end);
    expect(settle(c, end)).toMatchObject({ state: 'ACTIVE', lvl: 'RED' });
    expect(settle(c, end + 1).state).toBe('EXPIRED');
  });

  it('FR-DET-05 a heartbeat refreshes its beacon but never moves it', () => {
    const heartbeat = beacon('HEARTBEAT', {
      did: 'd0',
      hz: hzOf(0),
      seq: 1,
      t: T0 + 20 * SEC,
      s: 1400,
    });
    const c = only(run([stopped(0, 1000), heartbeat], T0 + 20 * SEC));
    expect(c.members.d0).toMatchObject({ last: T0 + 20 * SEC, seq: 1, road: { s: 1000 } });
    expect(c.head).toMatchObject({ s: 1000 });
  });

  it('FR-TRU-03 a crash expires ttl.crashS after its last event', () => {
    const c = only(run([beacon('CRASH', { did: 'd0', hz: hzOf(0), seq: 0, t: T0, s: 1000 })], T0));
    const end = T0 + config.ttl.crashS * SEC;
    expect(settle(c, end)).toMatchObject({ state: 'ACTIVE', lvl: 'RED_PLUS', kind: 'CRASH' });
    expect(settle(c, end + 1).state).toBe('EXPIRED');
  });

  it('FR-TRU-03, FR-CON-04 a team marker expires at its end time, or ttl.teamDefaultMin after it was placed', () => {
    const until = T0 + 30 * MIN;
    const c = only(run([team('TEAM_ON', { id: hzOf(900), t: T0, s: 1000, until })], T0));
    expect(settle(c, until)).toMatchObject({ state: 'ACTIVE', lvl: 'RED_PLUS', kind: 'TEAM' });
    expect(settle(c, until + 1).state).toBe('EXPIRED');

    const open = only(run([team('TEAM_ON', { id: hzOf(901), t: T0, s: 1000 })], T0));
    expect(open.expires).toBe(T0 + config.ttl.teamDefaultMin * MIN);
  });

  it('FR-TRU-03 a cluster clears when every beacon has resumed and no slow queue member is heard', () => {
    const resumed = beacon('RESUMED', { did: 'd0', hz: hzOf(0), seq: 1, t: T0 + SEC, s: 1000 });
    const c = only(run([stopped(0, 1000), resumed], T0 + 2 * SEC));
    expect(c).toMatchObject({ state: 'CLEARED', updated: T0 + 2 * SEC });
  });

  it('FR-TRU-03, FR-CON-04 a marker removed by a responder clears its cluster', () => {
    const on = team('TEAM_ON', { id: hzOf(900), t: T0, s: 1000 });
    const off = team('TEAM_OFF', { id: hzOf(900), t: T0 + MIN, s: 1000 });
    expect(only(run([on, off], T0 + MIN)).state).toBe('CLEARED');
  });

  it('FR-TRU-03, FR-QUE-05 Red becomes Amber slow traffic, then clears as the queue drains', () => {
    const ref = `C-${hzOf(0)}`;
    let state = run(
      [
        stopped(0, 1000),
        queue('QUEUE_JOIN', { did: 'q1', t: T0, s: 900, spd: SLOW, ref }),
        queue('QUEUE_JOIN', { did: 'q2', t: T0, s: 800, spd: SLOW, ref }),
      ],
      T0,
    );
    expect(only(state)).toMatchObject({ lvl: 'RED', kind: 'STOPPED' });

    const t1 = T0 + 10 * SEC;
    state = run(
      [
        beacon('RESUMED', { did: 'd0', hz: hzOf(0), seq: 1, t: t1, s: 1000 }),
        queue('QUEUE_POS', { did: 'q1', t: t1, s: 920, spd: FAST, ref }),
        queue('QUEUE_POS', { did: 'q2', t: t1, s: 820, spd: SLOW, ref }),
      ],
      t1,
      state,
    );
    const slow = only(state);
    expect(slow).toMatchObject({ state: 'ACTIVE', lvl: 'AMBER', kind: 'SLOW' });
    expect(Object.keys(slow.members)).toEqual(['q2']);

    const quiet = t1 + config.ttl.queueMemberS * SEC;
    expect(settle(slow, quiet)).toMatchObject({ state: 'ACTIVE', kind: 'SLOW' });
    expect(settle(slow, quiet + 1)).toMatchObject({ state: 'CLEARED', updated: quiet + 1 });
  });

  it('FR-TRU-03, FR-QUE-05 a stopped cluster stays Amber slow while the queue updates after its beacon times out (Q23)', () => {
    const ref = `C-${hzOf(0)}`;
    let state = run([stopped(0, 1000)], T0);
    let t = T0;
    for (; t <= T0 + 15 * MIN; t += 30 * SEC) {
      state = run([queue('QUEUE_POS', { did: 'q1', t, s: 900, spd: SLOW, ref })], t, state);
    }
    const last = t - 30 * SEC;
    const c = only(state);
    expect(settle(c, T0 + config.ttl.redS * SEC + 1)).toMatchObject({
      state: 'ACTIVE',
      kind: 'SLOW',
    });
    expect(settle(c, last + config.ttl.queueMemberS * SEC)).toMatchObject({
      state: 'ACTIVE',
      lvl: 'AMBER',
      kind: 'SLOW',
    });
    expect(settle(c, last + config.ttl.queueMemberS * SEC + 1).state).toBe('EXPIRED');
  });

  it('FR-TRU-03 a queue member at 15 km/h or more leaves the queue', () => {
    const ref = `C-${hzOf(0)}`;
    const state = run(
      [
        stopped(0, 1000),
        queue('QUEUE_JOIN', { did: 'q1', t: T0, s: 900, spd: SLOW, ref }),
        queue('QUEUE_POS', { did: 'q1', t: T0 + SEC, s: 950, spd: FAST, ref }),
      ],
      T0 + SEC,
    );
    expect(Object.keys(only(state).members)).toEqual(['d0']);
  });

  it('FR-TRU-03 cleared and expired clusters stay listed for clear.listedS', () => {
    const resumed = beacon('RESUMED', { did: 'd0', hz: hzOf(0), seq: 1, t: T0 + SEC, s: 1000 });
    const cleared = only(run([stopped(0, 1000), resumed], T0 + SEC));
    const end = T0 + SEC + config.clear.listedS * SEC;
    expect(listedAsCleared(cleared, end)).toBe(true);
    expect(listedAsCleared(cleared, end + 1)).toBe(false);
    expect(listedAsCleared(only(run([stopped(1, 1000)], T0)), T0)).toBe(false);
  });

  it('FR-TRU-03 an ended cluster is never reopened; a new hazard there opens a new cluster', () => {
    const resumed = beacon('RESUMED', { did: 'd0', hz: hzOf(0), seq: 1, t: T0 + SEC, s: 1000 });
    const cleared = run([stopped(0, 1000), resumed], T0 + SEC);
    const late = beacon('HEARTBEAT', { did: 'd0', hz: hzOf(0), seq: 2, t: T0 + 2 * SEC, s: 1000 });
    expect(run([stopped(0, 1000, T0 + 2 * SEC, { seq: 3 }), late], T0 + 2 * SEC, cleared)).toEqual(
      cleared,
    );
    const next = run([stopped(1, 1000, T0 + 3 * SEC)], T0 + 3 * SEC, cleared);
    expect(byId(next, `C-${hzOf(1)}`).state).toBe('ACTIVE');
    expect(byId(next, `C-${hzOf(0)}`).state).toBe('CLEARED');
    expect(settle(byId(next, `C-${hzOf(0)}`), T0 + 10 * MIN)).toBe(byId(next, `C-${hzOf(0)}`));
  });
});

describe('other effects (TD 10.2)', () => {
  it('FR-SLF-03 acks count each warned follower once, by cluster id or hazard id, capped', () => {
    const id = `C-${hzOf(0)}`;
    let state = run([stopped(0, 1000)], T0);
    state = [ack(id, 'w1'), ack(hzOf(0), 'w2'), ack(id, 'w1'), ack(`C-${hzOf(5)}`, 'w3')].reduce(
      applyEvent,
      state,
    );
    expect(byId(state, id).warnedBy).toEqual(['w1', 'w2']);

    const full = Array.from({ length: config.hazard.warnedByCap }, (_, i) => `w${i}`);
    const capped = { [id]: { ...byId(state, id), warnedBy: full } };
    expect(applyEvent(capped, ack(id, 'one-more'))).toEqual(capped);
  });

  it('FR-SOS-06 SOS answers mark only the crash beacon', () => {
    const crash = beacon('CRASH', { did: 'd0', hz: hzOf(0), seq: 0, t: T0, s: 1000 });
    const before = run([crash, stopped(1, 1010)], T0);
    const help = beacon('SOS_HELP', { did: 'd0', hz: hzOf(0), seq: 1, t: T0 + 15 * SEC, s: 1000 });
    const helped = applyEvent(before, help);
    const c = only(helped);
    expect(c.members.d0).toMatchObject({ sos: 'HELP', seq: 1, last: T0 });
    expect({ ...c, members: {} }).toEqual({ ...only(before), members: {} });

    const ok = beacon('SOS_OK', { did: 'd0', hz: hzOf(0), seq: 2, t: T0 + 20 * SEC, s: 1000 });
    expect(only(applyEvent(helped, ok)).members.d0?.sos).toBe('OK');
    const staleOk = beacon('SOS_OK', { did: 'd0', hz: hzOf(0), seq: 1, t: T0 + 20 * SEC, s: 1000 });
    expect(applyEvent(helped, staleOk)).toEqual(helped);
    const onStopped = beacon('SOS_HELP', { did: 'd1', hz: hzOf(1), seq: 1, t: T0, s: 1010 });
    expect(only(applyEvent(before, onStopped)).members.d1?.sos).toBe('NONE');
  });

  it('FR-SOS-06 a cluster is in fog once any member event carried the fog flag', () => {
    const ref = `C-${hzOf(0)}`;
    let state = run([stopped(0, 1000)], T0);
    expect(only(state).fog).toBe(false);
    state = run(
      [queue('QUEUE_JOIN', { did: 'q1', t: T0, s: 900, spd: SLOW, ref, fog: true })],
      T0,
      state,
    );
    expect(only(state).fog).toBe(true);
    state = run(
      [queue('QUEUE_POS', { did: 'q1', t: T0 + SEC, s: 990, spd: FAST, ref })],
      T0 + SEC,
      state,
    );
    expect(only(state).fog).toBe(true);
  });
});

describe('batch order and resends (TD 10.1, TD 21 invariant 6)', () => {
  it('FR-RLY-05 a queue event naming a hazard that opens later in the same batch still joins it', () => {
    const early = queue('QUEUE_JOIN', { did: 'q1', t: T0, s: 900, spd: SLOW, ref: hzOf(0) });
    const state = run([early, stopped(0, 1000)], T0);
    expect(Object.keys(only(state).members).sort()).toEqual(['d0', 'q1']);
    expect(run([early, stopped(0, 1000)], T0, state)).toEqual(state);
  });

  it('FR-RLY-05 a heartbeat ahead of its STOPPED in the same batch still refreshes it', () => {
    const hb = beacon('HEARTBEAT', { did: 'd0', hz: hzOf(0), seq: 1, t: T0 + 30 * SEC, s: 1000 });
    const c = only(run([hb, stopped(0, 1000)], T0 + 30 * SEC));
    expect(c.members.d0).toMatchObject({ seq: 1, last: T0 + 30 * SEC });
  });

  it('FR-RLY-05 a hazard that has resumed stays resumed when its older events arrive late', () => {
    const others = run([stopped(0, 1000), stopped(1, 1010)], T0);
    const resumed = beacon('RESUMED', { did: 'd0', hz: hzOf(0), seq: 1, t: T0 + SEC, s: 1000 });
    const after = run([resumed], T0 + SEC, others);
    const c = byId(after, `C-${hzOf(0)}`);
    expect(c.state).toBe('ACTIVE');
    expect(Object.keys(c.members)).toEqual(['d1']);
    expect(c.hzs).toEqual([hzOf(0), hzOf(1)]);
    expect(memberHzs(c)).toEqual([hzOf(1)]);
    expect(run([stopped(0, 1000)], T0 + SEC, after)).toEqual(after);
  });

  it('FR-QUE-01 a queue update whose ref and position find nothing stays with its cluster', () => {
    const start = run(
      [
        stopped(0, 1000),
        queue('QUEUE_JOIN', { did: 'q1', t: T0, s: 900, spd: SLOW, ref: hzOf(0) }),
      ],
      T0,
    );
    const lost = queue('QUEUE_POS', {
      did: 'q1',
      t: T0 + 20 * SEC,
      s: 1100,
      spd: SLOW,
      ref: hzOf(9),
    });
    const c = only(run([lost], T0 + 20 * SEC, start));
    expect(c.members.q1).toMatchObject({ last: T0 + 20 * SEC, road: { s: 1100 } });
  });

  it('FR-TRU-03 a beacon that timed out is EXPIRED even while a fast queue member is still heard', () => {
    const fastJoin = queue('QUEUE_JOIN', {
      did: 'q1',
      t: T0 + 85 * SEC,
      s: 900,
      spd: FAST,
      ref: hzOf(0),
    });
    const hb = beacon('HARD_BRAKE', { did: 'd0', hz: hzOf(0), seq: 0, t: T0, s: 1000, spd: 15 });
    const c = only(run([hb, fastJoin], T0 + 91 * SEC));
    expect(c.expires).toBeGreaterThan(T0 + 91 * SEC);
    expect(c.state).toBe('EXPIRED');
  });

  it('FR-QUE-01 a queuing device counts in one cluster at a time; a newer event moves it', () => {
    const start = run([stopped(0, 1000), stopped(1, 3000)], T0);
    const join = (t: number, ref: string) =>
      queue('QUEUE_JOIN', { did: 'q1', t, s: 900, spd: SLOW, ref });
    const moved = run([join(T0, hzOf(0)), join(T0 + SEC, hzOf(1))], T0 + SEC, start);
    expect(byId(moved, `C-${hzOf(0)}`).members.q1).toBeUndefined();
    expect(byId(moved, `C-${hzOf(1)}`).members.q1).toMatchObject({ role: 'QUEUE' });

    const left = queue('QUEUE_POS', {
      did: 'q1',
      t: T0 + 2 * SEC,
      s: 950,
      spd: FAST,
      ref: hzOf(0),
    });
    const gone = run([left], T0 + 2 * SEC, moved);
    expect(Object.values(gone).some((c) => c.members.q1 !== undefined)).toBe(false);
  });
});
