import {
  Event,
  TileState,
  config,
  type AlertLevel,
  type ClusterKind,
  type EventRoad,
  type TileState as TileStateType,
} from '@kohra/core/contracts';
import ngeohash from 'ngeohash';

const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

/** A ULID: 48-bit time plus 80 random bits, Crockford base32. */
export function ulid(now: number, random: () => number = Math.random): string {
  let time = '';
  let t = now;
  for (let i = 0; i < 10; i += 1) {
    time = CROCKFORD[t % 32] + time;
    t = Math.floor(t / 32);
  }
  let rand = '';
  for (let i = 0; i < 16; i += 1) rand += CROCKFORD[Math.floor(random() * 32)];
  return time + rand;
}

export interface FakeHazardOptions {
  stage: string;
  lat: number;
  lon: number;
  /** Matched road the hazard sits on; a hand-made tile may use any way id. */
  road: EventRoad;
  /** Direction of travel in degrees. */
  hdg: number;
}

export interface FakeStep {
  gh5: string;
  /** Fast-path payload for `hz/{gh5}`: the event plus `sts`, never `did`. */
  hz: Record<string, unknown>;
  /** Retained payload for `state/{gh5}`. */
  state: TileStateType;
  label: string;
}

const STEPS = [
  { type: 'HARD_BRAKE', lvl: 'AMBER', kind: 'HARD_BRAKE', ttlS: config.ttl.amberS },
  { type: 'STOPPED', lvl: 'RED', kind: 'STOPPED', ttlS: config.ttl.redS },
  { type: 'CRASH', lvl: 'RED_PLUS', kind: 'CRASH', ttlS: config.ttl.crashS },
  { type: 'RESUMED', lvl: null, kind: null, ttlS: 0 },
] as const satisfies readonly {
  type: string;
  lvl: AlertLevel | null;
  kind: ClusterKind | null;
  ttlS: number;
}[];

export const CYCLE_LENGTH = STEPS.length;

/**
 * One hazard's life on one tile, step by step: HARD_BRAKE (Amber), STOPPED (Red), CRASH reported
 * with the button (Red+), RESUMED (cluster cleared). Every message is parsed with its contract
 * schema before it is returned, and every event carries `flags.sim`.
 */
export function fakeStep(
  opts: FakeHazardOptions,
  hz: string,
  stepIndex: number,
  tileSeq: number,
  now: number,
  since: number,
): FakeStep {
  const step = STEPS[stepIndex % STEPS.length] ?? STEPS[0];
  const gh5 = ngeohash.encode(opts.lat, opts.lon, 5);
  const clusterId = `C-${hz}`;
  const flags = {
    noMotion: false,
    noMount: false,
    gradual: false,
    fog: true,
    sim: true,
    test: false,
  };
  const kmh = (v: number): number => v / 3.6;

  const event = Event.parse({
    v: 1,
    hz,
    seq: stepIndex,
    ref: stepIndex === 0 ? null : clusterId,
    home: gh5,
    type: step.type,
    t: now,
    gh5,
    pos: { lat: opts.lat, lon: opts.lon, acc: 6 },
    spd: step.type === 'HARD_BRAKE' ? kmh(35) : step.type === 'RESUMED' ? kmh(22) : 0,
    spdBefore: step.type === 'STOPPED' ? kmh(80) : null,
    hdg: opts.hdg,
    road: opts.road,
    prof: 'CAR',
    decel: step.type === 'HARD_BRAKE' ? 5.2 : null,
    flags: step.type === 'CRASH' ? { ...flags, manual: true } : flags,
    app: 'fake-hazards',
  });

  const point = {
    lat: opts.lat,
    lon: opts.lon,
    way: opts.road.way,
    dir: opts.road.dir,
    layer: opts.road.layer,
    s: opts.road.s,
  };
  const state = TileState.parse({
    v: 1,
    gh5,
    seq: tileSeq,
    ts: now,
    clusters:
      step.lvl === null || step.kind === null
        ? []
        : [
            {
              id: clusterId,
              lvl: step.lvl,
              kind: step.kind,
              state: 'ACTIVE',
              road: {
                way: opts.road.way,
                dir: opts.road.dir,
                layer: opts.road.layer,
                cls: opts.road.cls,
              },
              head: point,
              tail: point,
              qlen: 0,
              members: 1,
              warned: 0,
              hzs: [hz],
              since,
              updated: now,
              expires: now + step.ttlS * 1000,
            },
          ],
    cleared: step.lvl === null ? [clusterId] : [],
  });

  return {
    gh5,
    hz: { ...event, sts: now },
    state,
    label: step.lvl === null ? `${step.type} (cluster cleared)` : `${step.type} (${step.lvl})`,
  };
}
