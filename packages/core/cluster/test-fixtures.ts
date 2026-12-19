import { Event, ResponderEvent, td5EventStopped, type RoadDir } from '../contracts';
import type { ClusterAck, StreamEvent } from './types';

/** Shared by the core tests: every event is built from the TD 5 example and parsed. */

export const T0: number = td5EventStopped.t;
export const WAY: number = td5EventStopped.road.way;
export const SEED = 20261218;
export const SEC = 1000;

const METRES_PER_DEG_LAT = 111_195;

export const hzOf = (n: number): string => `01JFX7Q8M3K2W9V4T6R1${String(n).padStart(6, '0')}`;

export interface At {
  readonly s: number;
  readonly way?: number;
  readonly dir?: RoadDir;
  readonly layer?: number;
}

/** A position that moves north with `s`, and east with the way id, so straight-line distances are real. */
function placeAt(at: At) {
  const way = at.way ?? WAY;
  return {
    pos: {
      lat: td5EventStopped.pos.lat + at.s / METRES_PER_DEG_LAT,
      lon: td5EventStopped.pos.lon + (way - WAY) * 0.001,
      acc: 5,
    },
    road: { ...td5EventStopped.road, way, dir: at.dir ?? 1, layer: at.layer ?? 0, s: at.s },
  };
}

type BeaconType =
  'HARD_BRAKE' | 'STOPPED' | 'CRASH' | 'HEARTBEAT' | 'RESUMED' | 'SOS_OK' | 'SOS_HELP';

export interface BeaconOpts extends At {
  readonly did: string;
  readonly hz: string;
  readonly seq: number;
  readonly t: number;
  readonly gradual?: boolean;
  readonly fog?: boolean;
  /** m/s */
  readonly spd?: number;
  readonly ref?: string | null;
  readonly noRoad?: boolean;
}

export function beacon(type: BeaconType, o: BeaconOpts): StreamEvent {
  const { pos, road } = placeAt(o);
  const flags = { ...td5EventStopped.flags, gradual: o.gradual ?? false, fog: o.fog ?? false };
  const raw = {
    ...td5EventStopped,
    type,
    hz: o.hz,
    seq: o.seq,
    ref: o.ref ?? null,
    t: o.t,
    pos,
    road: o.noRoad ? null : road,
    spd: o.spd ?? 0,
    flags: type === 'CRASH' ? { ...flags, manual: true } : flags,
  };
  return { ...Event.parse(raw), did: o.did };
}

export interface QueueOpts extends At {
  readonly did: string;
  readonly t: number;
  /** m/s */
  readonly spd: number;
  readonly ref: string;
  readonly fog?: boolean;
}

export function queue(type: 'QUEUE_JOIN' | 'QUEUE_POS', o: QueueOpts): StreamEvent {
  const { pos, road } = placeAt(o);
  const raw = {
    ...td5EventStopped,
    type,
    hz: null,
    seq: null,
    ref: o.ref,
    t: o.t,
    pos,
    road,
    spd: o.spd,
    spdBefore: null,
    flags: { ...td5EventStopped.flags, fog: o.fog ?? false },
  };
  return { ...Event.parse(raw), did: o.did };
}

export interface TeamOpts extends At {
  readonly id: string;
  readonly t: number;
  readonly until?: number | null;
}

export function team(type: 'TEAM_ON' | 'TEAM_OFF', o: TeamOpts): ResponderEvent {
  const { pos, road } = placeAt(o);
  return ResponderEvent.parse({
    v: 1,
    id: o.id,
    type,
    t: o.t,
    gh5: td5EventStopped.gh5,
    home: td5EventStopped.gh5,
    pos: { lat: pos.lat, lon: pos.lon },
    road,
    note: '',
    until: o.until ?? null,
  });
}

export const ack = (ref: string, warnedId: string): ClusterAck => ({ type: 'ACK', ref, warnedId });
