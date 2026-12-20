import { describe, expect, it } from 'vitest';
import { Event, Gh5, TileState, config, type Event as EventType } from '@kohra/core/contracts';
import type { MatchSnapshot } from '@kohra/core/match';
import { createInProcessBus } from '../src/bus';
import { createVirtualDevice, type VirtualDevice } from '../src/device';
import { encodeGh5 } from '../src/geo';
import { createRng } from '../src/rng';
import { buildRoadChain, chainOrigin, poseOnChain, startAlongM } from '../src/road';
import { loadScenario } from '../src/scenarios';
import { loadScenarioTiles } from '../src/tiles';
import { delayedSighting, runWorld } from '../src/world';

const EMPTY_MATCH: MatchSnapshot = {
  match: null,
  path: null,
  stopContext: { expected: false },
  inTestArea: false,
  effectiveCls: null,
  hasTileCoverage: false,
};

const FLAGS = {
  noMotion: false,
  noMount: false,
  gradual: false,
  fog: true,
  sim: true,
  test: false,
} as const;

function nuhChain() {
  const scenario = loadScenario('replay-nuh');
  const tiles = loadScenarioTiles(scenario, { allowFixture: false }).tiles;
  const chain = buildRoadChain(
    tiles,
    chainOrigin(scenario, scenario.headingDeg, tiles),
    scenario.headingDeg,
  );
  return { scenario, tiles, chain, startSM: startAlongM(chain, scenario) };
}

function stoppedEvent(opts: {
  readonly lat: number;
  readonly lon: number;
  readonly headingDeg: number;
  readonly way: number;
  readonly dir: 1 | -1;
  readonly s: number;
  readonly t: number;
  readonly hz: string;
  readonly seq?: number;
  readonly type?: 'STOPPED' | 'HARD_BRAKE';
}): EventType {
  const gh5 = encodeGh5(opts.lat, opts.lon);
  return Event.parse({
    v: 1,
    hz: opts.hz,
    seq: opts.seq ?? 1,
    ref: null,
    home: gh5,
    type: opts.type ?? 'STOPPED',
    t: opts.t,
    gh5,
    pos: { lat: opts.lat, lon: opts.lon, acc: 5 },
    spd: opts.type === 'HARD_BRAKE' ? 18 : 0.2,
    spdBefore: 22,
    hdg: opts.headingDeg,
    road: {
      way: opts.way,
      dir: opts.dir,
      cls: 'motorway',
      layer: 0,
      s: opts.s,
      name: null,
    },
    prof: 'HEAVY',
    decel: 4.2,
    flags: FLAGS,
    app: 'sim-0.1.0',
  });
}

function stubDevice(covers: boolean, hits: { hz: number; state: number }): VirtualDevice {
  return {
    vehicleIndex: 1,
    profile: 'CAR',
    calibrate: () => 0,
    pushMotion: () => undefined,
    pushGps: () => ({ events: [], alert: null, ack: null }),
    onHz: () => {
      hits.hz += 1;
    },
    onState: () => {
      hits.state += 1;
    },
    subscribeFilters: () => [],
    coversTile: () => covers,
    match: () => EMPTY_MATCH,
    estimateSpeedMs: () => 0,
    currentAlert: () => null,
  };
}

describe('simulator P0 remaining bugs', () => {
  it('FR-SIM-04 Replay Nuh YAML and CLI start stay at 28.11291, 77.14283 heading 186', () => {
    const scenario = loadScenario('replay-nuh');
    expect(scenario.startLat).toBe(28.11291);
    expect(scenario.startLon).toBe(77.14283);
    expect(scenario.headingDeg).toBe(186);
    const { chain, startSM } = nuhChain();
    const pose = poseOnChain(chain, startSM);
    expect(pose.lat).toBeCloseTo(28.11291, 4);
    expect(pose.lon).toBeCloseTo(77.14283, 4);
  });

  it('FR-SIM-04 city-red-lights chain stays on Sangunabai Bhoj Path', () => {
    const scenario = loadScenario('city-red-lights');
    const tiles = loadScenarioTiles(scenario, { allowFixture: false }).tiles;
    const chain = buildRoadChain(
      tiles,
      chainOrigin(scenario, scenario.headingDeg, tiles),
      scenario.headingDeg,
    );
    const ids = new Set(chain.path.segments.map((segment) => segment.way));
    const names = new Set<string>();
    for (const tile of tiles) {
      for (const way of tile.ways) {
        if (ids.has(way.id) && way.n) names.add(way.n);
      }
    }
    expect([...names]).toContain('Sangunabai Bhoj Path');
    expect([...names].some((name) => name.toLowerCase().includes('sinhagad'))).toBe(false);
    const start = poseOnChain(chain, startAlongM(chain, scenario));
    expect(start.lat).toBeCloseTo(scenario.startLat, 4);
    expect(start.lon).toBeCloseTo(scenario.startLon, 4);
  }, 120_000);

  it('FR-SIM-01 reaction delay uses the sighting from config.phys.reactionS earlier', () => {
    const delayS = config.phys.reactionS.CAR;
    const history = [
      { tS: -delayS, gapM: 30, speedMs: 20 },
      { tS: 0, gapM: 28, speedMs: 20 },
      { tS: delayS, gapM: 20, speedMs: 18 },
    ];
    expect(delayedSighting(history, 0, delayS)?.gapM).toBe(30);
    expect(delayedSighting(history, delayS, delayS)?.gapM).toBe(28);
    expect(delayedSighting(history, delayS, delayS)?.speedMs).toBe(20);
  });

  it('FR-SIM-05 warning lead time is distance over speed at the first alert', async () => {
    const { scenario, tiles } = nuhChain();
    const result = await runWorld({
      scenario,
      tiles,
      seed: 1,
      adoption: 100,
      kohra: true,
    });
    expect(result.warningLeadTimesS.length).toBeGreaterThan(0);
    for (const leadS of result.warningLeadTimesS) {
      expect(leadS).toBeGreaterThan(0);
      expect(leadS).toBeLessThan(scenario.durationS);
    }
    const alerted = result.vehicles.filter((vehicle) => vehicle.firstAlertAtS !== null);
    expect(alerted.length).toBe(result.warningLeadTimesS.length);
    for (const vehicle of alerted) {
      expect(vehicle.firstAlertDistM).not.toBeNull();
      expect(vehicle.firstAlertSpeedMs).not.toBeNull();
      const distM = vehicle.firstAlertDistM ?? 0;
      const speedMs = vehicle.firstAlertSpeedMs ?? 0;
      expect(speedMs).toBeGreaterThan(0);
      expect(result.warningLeadTimesS).toContain(distM / speedMs);
    }
  }, 120_000);

  it('FR-SIM-01 ack src is fast for a fast-path hazard and state for tile state', () => {
    const { tiles, chain, startSM } = nuhChain();
    const follower = poseOnChain(chain, startSM - 250);
    const hazard = poseOnChain(chain, startSM - 50);
    const device = createVirtualDevice({
      vehicleIndex: 9,
      profile: 'CAR',
      tiles,
      seed: 1,
    });
    const rng = createRng(1);
    const t0 = 1_766_030_400_000;
    device.calibrate(t0, follower.lat, follower.lon, follower.headingDeg, rng);
    device.pushGps({
      lat: follower.lat,
      lon: follower.lon,
      speedMs: 22,
      headingDeg: follower.headingDeg,
      tMs: t0,
      rng,
      visibilityM: 15,
    });
    const match = device.match().match;
    expect(match).not.toBeNull();
    if (!match) return;
    const event = stoppedEvent({
      lat: hazard.lat,
      lon: hazard.lon,
      headingDeg: hazard.headingDeg,
      way: match.way,
      dir: match.dir,
      s: match.sM,
      t: t0 + 1000,
      hz: '01JFX7Q8M3K2W9V4T6R1Y5Z0AB',
    });
    device.onHz({ ...event, sts: t0 + 1000 }, t0 + 1000);
    const fast = device.pushGps({
      lat: follower.lat,
      lon: follower.lon,
      speedMs: 22,
      headingDeg: follower.headingDeg,
      tMs: t0 + 1000,
      rng,
      visibilityM: 15,
    });
    expect(fast.ack?.src).toBe('fast');

    const stateDevice = createVirtualDevice({
      vehicleIndex: 8,
      profile: 'CAR',
      tiles,
      seed: 1,
    });
    const stateRng = createRng(1);
    stateDevice.calibrate(t0, follower.lat, follower.lon, follower.headingDeg, stateRng);
    stateDevice.pushGps({
      lat: follower.lat,
      lon: follower.lon,
      speedMs: 22,
      headingDeg: follower.headingDeg,
      tMs: t0,
      rng: stateRng,
      visibilityM: 15,
    });
    const gh5 = Gh5.parse(encodeGh5(hazard.lat, hazard.lon));
    const state = TileState.parse({
      v: 1,
      gh5,
      seq: 1,
      ts: t0 + 1000,
      clusters: [
        {
          id: 'C-01JFX7Q8M3K2W9V4T6R1Y5Z0AB',
          lvl: 'RED',
          kind: 'STOPPED',
          state: 'ACTIVE',
          road: { way: match.way, dir: match.dir, layer: 0, cls: 'motorway' },
          head: {
            lat: hazard.lat,
            lon: hazard.lon,
            way: match.way,
            dir: match.dir,
            layer: 0,
            s: match.sM,
          },
          tail: {
            lat: hazard.lat,
            lon: hazard.lon,
            way: match.way,
            dir: match.dir,
            layer: 0,
            s: match.sM,
          },
          qlen: 0,
          members: 1,
          warned: 0,
          hzs: ['01JFX7Q8M3K2W9V4T6R1Y5Z0AB'],
          since: t0,
          updated: t0 + 1000,
          expires: t0 + 600_000,
        },
      ],
      cleared: [],
    });
    stateDevice.onState(state, t0 + 1000);
    const fromState = stateDevice.pushGps({
      lat: follower.lat,
      lon: follower.lon,
      speedMs: 22,
      headingDeg: follower.headingDeg,
      tMs: t0 + 1000,
      rng: stateRng,
      visibilityM: 15,
    });
    expect(fromState.ack?.src).toBe('state');
  });

  it('FR-QUE-02 batch retained tile state publishes at most once per second', () => {
    const bus = createInProcessBus(createRng(1));
    const hits = { hz: 0, state: 0 };
    const devices = [stubDevice(true, hits)];
    const first = stoppedEvent({
      lat: 28.11291,
      lon: 77.14283,
      headingDeg: 186,
      way: 1146421895,
      dir: 1,
      s: 100,
      t: 1_000,
      hz: '01JFX7Q8M3K2W9V4T6R1Y5Z0AB',
      seq: 0,
      type: 'HARD_BRAKE',
    });
    bus.publishEvent(first, 'sim-0', 1_000);
    bus.advance(20_000, devices);
    const afterFirst = bus.metrics().statePublishMs.map((row) => row.atMs);
    expect(afterFirst.length).toBe(1);
    const second = stoppedEvent({
      lat: 28.11291,
      lon: 77.14283,
      headingDeg: 186,
      way: 1146421895,
      dir: 1,
      s: 100,
      t: 20_100,
      hz: '01JFX7Q8M3K2W9V4T6R1Y5Z0AB',
      seq: 1,
      type: 'STOPPED',
    });
    bus.publishEvent(second, 'sim-0', 20_100);
    bus.advance(20_200, devices);
    expect(bus.metrics().statePublishMs.map((row) => row.atMs)).toEqual(afterFirst);
    const gapMs = 1000 / config.hazard.retainedPerTilePerS;
    bus.advance(20_000 + gapMs + 200, devices);
    const times = bus.metrics().statePublishMs.map((row) => row.atMs);
    expect(times.length).toBe(2);
    expect((times[1] ?? 0) - (times[0] ?? 0)).toBeGreaterThanOrEqual(gapMs);
  });

  it('FR-RLY-02 batch delivers hz and state only to devices that subscribe to the tile', () => {
    const bus = createInProcessBus(createRng(1));
    const near = { hz: 0, state: 0 };
    const far = { hz: 0, state: 0 };
    const devices = [stubDevice(true, near), stubDevice(false, far)];
    const event = stoppedEvent({
      lat: 28.11291,
      lon: 77.14283,
      headingDeg: 186,
      way: 1146421895,
      dir: 1,
      s: 100,
      t: 1_000,
      hz: '01JFX7Q8M3K2W9V4T6R1Y5Z0AB',
      seq: 0,
      type: 'HARD_BRAKE',
    });
    bus.publishEvent(event, 'sim-0', 1_000);
    bus.advance(20_000, devices);
    bus.advance(30_000, devices);
    expect(near.hz).toBeGreaterThan(0);
    expect(near.state).toBeGreaterThan(0);
    expect(far.hz).toBe(0);
    expect(far.state).toBe(0);
  });

  it('FR-RLY-04 two gradual stops in one place become Red', () => {
    const { tiles, chain, startSM } = nuhChain();
    const follower = poseOnChain(chain, startSM - 250);
    const hazard = poseOnChain(chain, startSM - 50);
    const device = createVirtualDevice({
      vehicleIndex: 9,
      profile: 'CAR',
      tiles,
      seed: 1,
    });
    const rng = createRng(1);
    const t0 = 1_766_030_400_000;
    device.calibrate(t0, follower.lat, follower.lon, follower.headingDeg, rng);
    device.pushGps({
      lat: follower.lat,
      lon: follower.lon,
      speedMs: 22,
      headingDeg: follower.headingDeg,
      tMs: t0,
      rng,
      visibilityM: 1000,
    });
    const match = device.match().match;
    expect(match).not.toBeNull();
    if (!match) return;
    const gradualFlags = { ...FLAGS, gradual: true };
    const first = stoppedEvent({
      lat: hazard.lat,
      lon: hazard.lon,
      headingDeg: hazard.headingDeg,
      way: match.way,
      dir: match.dir,
      s: match.sM,
      t: t0 + 1000,
      hz: '01JFX7Q8M3K2W9V4T6R1Y5Z0AB',
    });
    const second = stoppedEvent({
      lat: hazard.lat,
      lon: hazard.lon,
      headingDeg: hazard.headingDeg,
      way: match.way,
      dir: match.dir,
      s: match.sM,
      t: t0 + 1000,
      hz: '01JFX7Q8M3K2W9V4T6R1Y5Z0AC',
    });
    device.onHz({ ...first, flags: gradualFlags, sts: t0 + 1000 }, t0 + 1000);
    device.onHz({ ...second, flags: gradualFlags, sts: t0 + 1000 }, t0 + 1000);
    const heard = device.pushGps({
      lat: follower.lat,
      lon: follower.lon,
      speedMs: 22,
      headingDeg: follower.headingDeg,
      tMs: t0 + 1000,
      rng,
      visibilityM: 1000,
    });
    expect(heard.alert?.lvl).toBe('RED');
  });
});
