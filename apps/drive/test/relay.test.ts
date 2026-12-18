import { describe, expect, it } from 'vitest';
import type { HeldFastHazard } from '../src/engine';
import { mergeRelayPlaces } from '../src/engine';
import { mockLevelOf } from './mock-severity';

const hazard: HeldFastHazard = {
  id: '01JFXA0000CRASH0000000000A',
  home: 'tsyz8',
  gh5: 'tsyz8',
  type: 'CRASH',
  gradual: false,
  lat: 28.05,
  lon: 77.01,
  way: 1,
  dir: 1,
  layer: 0,
  cls: 'motorway',
  s: 300,
  hdg: 90,
  eventTMs: 100,
  receivedAtMs: 100,
  updatedAtMs: 100,
  expiresAtMs: 500,
};
const relay = {
  clusters: new Map(),
  fastHazards: new Map([[hazard.id, hazard]]),
  ownHz: null,
  isOnline: true,
  offlineSinceMs: null,
  nowMs: 101,
};

describe('Drive fast-path severity', () => {
  it('FR-RLY-03 evaluates fast events through the injected test severity', () => {
    expect(mergeRelayPlaces({ ...relay, levelOf: mockLevelOf })).toMatchObject([
      { ref: hazard.id, lvl: 'RED_PLUS', kind: 'CRASH' },
    ]);
  });

  it('FR-RLY-03 waits for authoritative tile severity when no provider is wired', () => {
    expect(mergeRelayPlaces(relay)).toEqual([]);
  });
});
