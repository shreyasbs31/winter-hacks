import type { ClusterChange, IncidentSummary } from '@kohra/core/contracts';
import { describe, expect, it } from 'vitest';
import { sortIncidents } from '../src/model/incidents';

const cluster = (id: string, lvl: ClusterChange['lvl']): ClusterChange => ({
  id,
  lvl,
  kind: 'CRASH',
  state: 'ACTIVE',
  road: { way: 1, dir: 1, layer: 0, cls: 'motorway' },
  head: { lat: 28.07, lon: 77.03, way: 1, dir: 1, layer: 0, s: 10 },
  tail: { lat: 28.071, lon: 77.031, way: 1, dir: 1, layer: 0, s: 4 },
  qlen: 20,
  members: 2,
  warned: 1,
  hzs: ['01JFX7Q8M3K2W9V4T6R1Y5Z0AB'],
  since: 1,
  updated: 2,
  expires: 3,
  gh5: 'ttnfv',
});

const incident = (id: string, clusterId: string, updated: number): IncidentSummary => ({
  id,
  kind: 'CRASH',
  status: 'CONFIRMED',
  pos: { lat: 28.07, lon: 77.03 },
  roadName: 'NH',
  dir: 180,
  clusterId,
  home: 'ttnfv',
  members: 2,
  qlen: 20,
  sos: 'NONE',
  created: 1,
  updated,
});

describe('incident list', () => {
  it('FR-CON-03 sorts by level then time', () => {
    const clusters = new Map<string, ClusterChange>([
      ['C-01JFX7Q8M3K2W9V4T6R1Y5Z0AA', cluster('C-01JFX7Q8M3K2W9V4T6R1Y5Z0AA', 'AMBER')],
      ['C-01JFX7Q8M3K2W9V4T6R1Y5Z0AB', cluster('C-01JFX7Q8M3K2W9V4T6R1Y5Z0AB', 'RED_PLUS')],
      ['C-01JFX7Q8M3K2W9V4T6R1Y5Z0AC', cluster('C-01JFX7Q8M3K2W9V4T6R1Y5Z0AC', 'RED')],
    ]);
    const sorted = sortIncidents(
      [
        incident('I-01JFX7Q8M3K2W9V4T6R1Y5Z0AA', 'C-01JFX7Q8M3K2W9V4T6R1Y5Z0AA', 50),
        incident('I-01JFX7Q8M3K2W9V4T6R1Y5Z0AB', 'C-01JFX7Q8M3K2W9V4T6R1Y5Z0AB', 10),
        incident('I-01JFX7Q8M3K2W9V4T6R1Y5Z0AC', 'C-01JFX7Q8M3K2W9V4T6R1Y5Z0AC', 40),
        incident('I-01JFX7Q8M3K2W9V4T6R1Y5Z0AD', 'C-01JFX7Q8M3K2W9V4T6R1Y5Z0AB', 30),
      ],
      clusters,
    );
    expect(sorted.map((item) => item.id)).toEqual([
      'I-01JFX7Q8M3K2W9V4T6R1Y5Z0AD',
      'I-01JFX7Q8M3K2W9V4T6R1Y5Z0AB',
      'I-01JFX7Q8M3K2W9V4T6R1Y5Z0AC',
      'I-01JFX7Q8M3K2W9V4T6R1Y5Z0AA',
    ]);
  });
});
