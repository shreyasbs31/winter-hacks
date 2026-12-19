import {
  config,
  type LatLon,
  type RoadTile,
  type TileCluster,
  type TileWay,
} from '@kohra/core/contracts';
import { distanceM } from '@kohra/core/match';
import { describe, expect, it } from 'vitest';
import {
  brakeZoneM,
  buildMapScene,
  traceBack,
  traceWaysOf,
  type HeldCluster,
  type HeldFastHazard,
  type RelayPlace,
} from '../src/engine';

const EARTH_RADIUS_M = 6_371_008.8;
const ORIGIN: LatLon = { lat: 28.07121, lon: 77.03452 };

function east(m: number, north = 0): LatLon {
  const rad = Math.PI / 180;
  return {
    lat: Math.round((ORIGIN.lat + north / EARTH_RADIUS_M / rad) * 1e6) / 1e6,
    lon:
      Math.round((ORIGIN.lon + m / (EARTH_RADIUS_M * Math.cos(ORIGIN.lat * rad)) / rad) * 1e6) /
      1e6,
  };
}

function varint(val: number): string {
  let sgn = val < 0 ? ~(val << 1) : val << 1;
  let out = '';
  while (sgn >= 0x20) {
    out += String.fromCharCode((0x20 | (sgn & 0x1f)) + 63);
    sgn >>>= 5;
  }
  return out + String.fromCharCode(sgn + 63);
}

function polyline6(points: readonly LatLon[]): string {
  let out = '';
  let lat = 0;
  let lon = 0;
  for (const p of points) {
    const a = Math.round(p.lat * 1e6);
    const b = Math.round(p.lon * 1e6);
    out += varint(a - lat) + varint(b - lon);
    lat = a;
    lon = b;
  }
  return out;
}

function way(
  id: number,
  points: readonly LatLon[],
  o: -1 | 0 | 1,
  nx: number[],
  pv: number[],
): TileWay {
  return {
    id,
    c: 0,
    lnk: 0,
    o,
    l: 0,
    b: 0,
    t: 0,
    ms: null,
    n: 'NH 48',
    g: polyline6(points),
    nx,
    pv,
  };
}

function tile(ways: readonly TileWay[]): RoadTile {
  return {
    v: 1,
    gh5: 'ttnfv',
    built: '2026-12-18T00:00:00Z',
    osm: '2026-12-18T00:00:00Z',
    ways: [...ways],
    stops: [],
  };
}

/** Main road west to east, split at 400 m where a side road joins from the north at a right angle. */
const main1 = way(1, [east(0), east(200), east(400)], 0, [2, 3], []);
const main2 = way(2, [east(400), east(800)], 0, [], [1, 3]);
const side = way(3, [east(400, 300), east(400)], 0, [1, 2], []);
const ways = traceWaysOf([tile([main1, main2, side])]);

function pathLengthM(points: readonly LatLon[]): number {
  let sum = 0;
  for (let i = 1; i < points.length; i += 1) {
    const a = points[i - 1];
    const b = points[i];
    if (a && b) sum += distanceM(a, b);
  }
  return sum;
}

describe('map view base roads', () => {
  it('FR-MAP-02 every loaded tile way becomes a drawable road with its class, once', () => {
    const twice = traceWaysOf([tile([main1, main2, side]), tile([main2])]);
    expect([...twice.keys()].sort()).toEqual([1, 2, 3]);
    expect(twice.get(1)).toMatchObject({ cls: 'motorway', name: 'NH 48' });
    expect(twice.get(1)?.points).toHaveLength(3);
  });
});

describe('map view road tracing', () => {
  it('FR-MAP-04 a queue line follows two joined ways back to its tail', () => {
    const line = traceBack(ways, { way: 2, dir: 1, s: 100 }, 300);
    expect(distanceM(line[0] ?? ORIGIN, east(500))).toBeLessThan(1);
    expect(distanceM(line.at(-1) ?? ORIGIN, east(200))).toBeLessThan(1);
    expect(pathLengthM(line)).toBeCloseTo(300, 0);
  });

  it('FR-MAP-04 at a right-angle side road the line stays on the main road', () => {
    const line = traceBack(ways, { way: 2, dir: 1, s: 100 }, 250);
    expect(line.every((p) => Math.abs(p.lat - ORIGIN.lat) < 1e-5)).toBe(true);
    expect(distanceM(line.at(-1) ?? ORIGIN, east(250))).toBeLessThan(1);
  });

  it('FR-MAP-04 the line stops where every joining way turns more than path.maxTurnDeg', () => {
    const noMain = traceWaysOf([tile([main2, side])]);
    const line = traceBack(noMain, { way: 2, dir: 1, s: 100 }, 300);
    expect(distanceM(line.at(-1) ?? ORIGIN, east(400))).toBeLessThan(1);
    expect(pathLengthM(line)).toBeCloseTo(100, 0);
  });

  it('FR-MAP-04 a westbound queue traces back east onto the way it came from', () => {
    const line = traceBack(ways, { way: 1, dir: -1, s: 100 }, 150);
    expect(distanceM(line[0] ?? ORIGIN, east(300))).toBeLessThan(1);
    expect(distanceM(line.at(-1) ?? ORIGIN, east(450))).toBeLessThan(1);
  });

  it('FR-MAP-04 a one-way road is never traced against its direction', () => {
    const oneWay = traceWaysOf([tile([{ ...main1, o: -1 }, main2, side])]);
    const line = traceBack(oneWay, { way: 2, dir: 1, s: 100 }, 300);
    expect(pathLengthM(line)).toBeCloseTo(100, 0);
  });
});

describe('map view braking zone', () => {
  it('FR-MAP-05 at 80 km/h in a Car the zone is 83 m long', () => {
    expect(Math.round(brakeZoneM(80 / 3.6, 'CAR'))).toBe(83);
  });

  it('FR-MAP-05 parked, the zone is map.brakeZoneMinM', () => {
    expect(brakeZoneM(0, 'CAR')).toBe(config.map.brakeZoneMinM);
  });

  it('FR-MAP-05 a Heavy vehicle needs a longer zone than a Car at the same speed', () => {
    expect(brakeZoneM(25, 'HEAVY')).toBeGreaterThan(brakeZoneM(25, 'CAR'));
  });
});

const cluster: TileCluster = {
  id: 'C-01JFX7Q8M3K2W9V4T6R1Y5Z0AB',
  lvl: 'RED',
  kind: 'STOPPED',
  state: 'ACTIVE',
  road: { way: 2, dir: 1, layer: 0, cls: 'motorway' },
  head: { ...east(700), way: 2, dir: 1, layer: 0, s: 300 },
  tail: { ...east(500), way: 2, dir: 1, layer: 0, s: 100 },
  qlen: 200,
  members: 3,
  warned: 4,
  hzs: ['01JFX9A1B2C3D4E5F6G7H8J9K0'],
  since: 1,
  updated: 2,
  expires: 9_999_999_999_999,
};
const held: HeldCluster = { cluster, home: 'ttnfv', receivedAtMs: 2 };

const fast: HeldFastHazard = {
  id: '01JFXA0000CRASH0000000000A',
  home: 'ttnfv',
  gh5: 'ttnfv',
  type: 'CRASH',
  gradual: false,
  ...east(100, 2000),
  way: null,
  dir: null,
  layer: null,
  cls: null,
  s: null,
  hdg: 90,
  eventTMs: 1,
  receivedAtMs: 1,
  updatedAtMs: 1,
  expiresAtMs: 9_999_999_999_999,
};

function place(
  ref: string,
  source: 'fast' | 'state',
  lvl: RelayPlace['lvl'],
  at: LatLon,
): RelayPlace {
  return {
    ref,
    home: 'ttnfv',
    gh5: 'ttnfv',
    source,
    lvl,
    kind: source === 'state' ? 'STOPPED' : 'CRASH',
    isOldOffline: false,
    ...at,
    way: null,
    dir: null,
    layer: null,
    cls: null,
    hdg: null,
    eventTMs: 1,
    receivedAtMs: 1,
    expiresAtMs: 9_999_999_999_999,
    hzs: [],
  };
}

describe('map view scene', () => {
  const scene = buildMapScene({
    places: [
      place(cluster.id, 'state', 'RED', cluster.tail),
      place(fast.id, 'fast', 'RED_PLUS', fast),
    ],
    clusters: new Map([[cluster.id, held]]),
    fastHazards: new Map([[fast.id, fast]]),
    ways,
    speedMs: 0,
    profile: 'CAR',
    me: { ...east(0), headingDeg: 90 },
  });

  it('FR-MAP-03 every held place is drawn in its level, a cluster at its head', () => {
    expect(scene.hazards).toHaveLength(2);
    expect(scene.hazards[0]).toMatchObject({ ref: cluster.id, lvl: 'RED', kind: 'STOPPED' });
    expect(distanceM(scene.hazards[0] ?? ORIGIN, east(700))).toBeLessThan(1);
    expect(scene.hazards[1]).toMatchObject({ ref: fast.id, lvl: 'RED_PLUS', kind: 'CRASH' });
  });

  it('FR-MAP-04 a cluster queue is drawn from its head back to its tail with its length', () => {
    expect(scene.queues).toHaveLength(1);
    const q = scene.queues[0];
    expect(q?.lengthM).toBe(200);
    expect(distanceM(q?.coords.at(-1) ?? ORIGIN, east(500))).toBeLessThan(1);
  });

  it('FR-MAP-05 the braking zone starts at the tail and runs back along the road', () => {
    expect(scene.zones).toHaveLength(1);
    const z = scene.zones[0];
    expect(distanceM(z?.coords[0] ?? ORIGIN, east(500))).toBeLessThan(1);
    expect(pathLengthM(z?.coords ?? [])).toBeCloseTo(config.map.brakeZoneMinM, 0);
  });

  it('FR-MAP-07 the scene holds only hazard places and the driver’s own fix', () => {
    expect(Object.keys(scene).sort()).toEqual(['hazards', 'me', 'queues', 'zones']);
    expect(scene.hazards.map((h) => h.ref)).toEqual([cluster.id, fast.id]);
  });
});
