/**
 * The TD 5 example payloads, verbatim. `contracts.test.ts` checks that these equal the JSON in
 * docs/TECHNICAL_DESIGN.md and parse, so tests elsewhere can start from a known-good message.
 */

export const td5EventStopped = {
  v: 1,
  hz: '01JFX7Q8M3K2W9V4T6R1Y5Z0AB',
  seq: 1,
  ref: null,
  home: 'ttnfv',
  type: 'STOPPED',
  t: 1766030400123,
  gh5: 'ttnfv',
  pos: { lat: 28.07121, lon: 77.03452, acc: 6.5 },
  spd: 0.4,
  spdBefore: 22.1,
  hdg: 184.0,
  road: {
    way: 123456789,
    dir: 1,
    cls: 'motorway',
    layer: 0,
    s: 1534.2,
    name: 'Delhi-Mumbai Expressway',
  },
  prof: 'HEAVY',
  decel: 4.2,
  flags: { noMotion: false, noMount: false, gradual: false, fog: true, sim: false, test: false },
  app: '1.1.0',
} as const;

export const td5TileState = {
  v: 1,
  gh5: 'ttnfv',
  seq: 4182,
  ts: 1766030401950,
  clusters: [
    {
      id: 'C-01JFX7Q8M3K2W9V4T6R1Y5Z0AB',
      lvl: 'RED',
      kind: 'STOPPED',
      state: 'ACTIVE',
      road: { way: 123456789, dir: 1, layer: 0, cls: 'motorway' },
      head: { lat: 28.07121, lon: 77.03452, way: 123456789, dir: 1, layer: 0, s: 1534.2 },
      tail: { lat: 28.07433, lon: 77.03401, way: 123456789, dir: 1, layer: 0, s: 1189.0 },
      qlen: 345,
      members: 6,
      warned: 23,
      hzs: ['01JFX7Q8M3K2W9V4T6R1Y5Z0AB', '01JFX7R2B6N1D8F3H5K7M9P0QS'],
      since: 1766030380001,
      updated: 1766030401900,
      expires: 1766031001900,
    },
  ],
  cleared: ['C-01JFX6NQ4V8W2E5R7T9Y1U3I0O'],
} as const;
