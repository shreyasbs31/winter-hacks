import {
  ResponderEvent,
  config,
  type EventRoad,
  type Gh5,
  type LatLon,
  type ResponderEvent as ResponderEventType,
  type RoadDir,
} from '@kohra/core/contracts';
import { toEventRoad, type RoadMatch } from '@kohra/core/match';
import { encodeGh5 } from '../adapters/geohash';
import { ulid } from './ulid';

export function eventRoadForDir(match: RoadMatch, dir: RoadDir): EventRoad {
  const s =
    dir === match.dir
      ? match.sM
      : Math.max(0, Math.min(match.wayLengthM, match.wayLengthM - match.sM));
  return toEventRoad({ ...match, dir, sM: s });
}

export function teamUntilMs(nowMs: number): number {
  return nowMs + config.ttl.teamDefaultMin * 60_000;
}

export function buildTeamOn(input: {
  readonly nowMs: number;
  readonly pos: LatLon;
  readonly road: EventRoad;
  readonly note?: string;
  readonly id?: string;
}): ResponderEventType {
  const gh5: Gh5 = encodeGh5(input.pos.lat, input.pos.lon);
  return ResponderEvent.parse({
    v: 1,
    id: input.id ?? ulid(input.nowMs),
    type: 'TEAM_ON',
    t: Math.round(input.nowMs),
    gh5,
    home: gh5,
    pos: { lat: input.pos.lat, lon: input.pos.lon },
    road: input.road,
    note: input.note ?? '',
    until: teamUntilMs(Math.round(input.nowMs)),
  });
}

export function buildTeamOff(input: {
  readonly nowMs: number;
  readonly id: string;
  readonly pos: LatLon;
  readonly road: EventRoad;
  readonly gh5: Gh5;
  readonly note?: string;
}): ResponderEventType {
  return ResponderEvent.parse({
    v: 1,
    id: input.id,
    type: 'TEAM_OFF',
    t: Math.round(input.nowMs),
    gh5: input.gh5,
    home: input.gh5,
    pos: { lat: input.pos.lat, lon: input.pos.lon },
    road: input.road,
    note: input.note ?? '',
    until: null,
  });
}

export function teamMarkerIdFromCluster(clusterId: string): string | null {
  return clusterId.startsWith('C-') ? clusterId.slice(2) : null;
}
