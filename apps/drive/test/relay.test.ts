import { describe, expect, it } from 'vitest';
import type { HeldFastHazard } from '../src/engine';
import { mergeRelayPlaces } from '../src/engine';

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
  it.each([
    { type: 'CRASH', gradual: false, level: 'RED_PLUS' },
    { type: 'TEAM', gradual: false, level: 'RED_PLUS' },
    { type: 'HARD_BRAKE', gradual: false, level: 'AMBER' },
    { type: 'STOPPED', gradual: false, level: 'RED' },
    { type: 'STOPPED', gradual: true, level: 'AMBER' },
  ] satisfies readonly { type: HeldFastHazard['type']; gradual: boolean; level: string }[])(
    'FR-RLY-03 shows $type at $level before tile state arrives (gradual=$gradual)',
    ({ type, gradual, level }) => {
      const fastHazards = new Map([[hazard.id, { ...hazard, type, gradual }]]);
      expect(mergeRelayPlaces({ ...relay, fastHazards })).toMatchObject([
        { ref: hazard.id, lvl: level, kind: type },
      ]);
    },
  );

  it('FR-CON-04 a team marker keeps a null heading so two-way relevance can use the road', () => {
    const fastHazards = new Map([[hazard.id, { ...hazard, type: 'TEAM' as const, hdg: null }]]);
    expect(mergeRelayPlaces({ ...relay, fastHazards })).toMatchObject([
      { ref: hazard.id, lvl: 'RED_PLUS', kind: 'TEAM', hdg: null },
    ]);
  });
});
