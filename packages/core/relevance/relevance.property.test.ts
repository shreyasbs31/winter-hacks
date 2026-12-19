import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  RoadTile,
  config,
  type AlertLevel,
  type LatLon,
  type TileWay,
} from '@kohra/core/contracts';
import { buildLookAheadPath, createRoadIndex } from '@kohra/core/match';
import { kmhToMs } from '@kohra/core/physics';
import { SEED } from '../cluster/test-fixtures';
import { evaluateRelevance, warningDistanceM, type RelevanceTarget } from './index';

const EARTH_RADIUS_M = 6_371_008.8;
const DEG_TO_RAD = Math.PI / 180;
const RAD_TO_DEG = 180 / Math.PI;
const ORIGIN: LatLon = { lat: 28.07121, lon: 77.03452 };

function encodeSignedVarint(val: number): string {
  let sgn = val < 0 ? ~(val << 1) : val << 1;
  let out = '';
  while (sgn >= 0x20) {
    out += String.fromCharCode((0x20 | (sgn & 0x1f)) + 63);
    sgn >>>= 5;
  }
  out += String.fromCharCode(sgn + 63);
  return out;
}

function encodePolyline6(points: readonly LatLon[]): string {
  let out = '';
  let prevLat = 0;
  let prevLon = 0;
  for (const pt of points) {
    const latE6 = Math.round(pt.lat * 1e6);
    const lonE6 = Math.round(pt.lon * 1e6);
    out += encodeSignedVarint(latE6 - prevLat);
    out += encodeSignedVarint(lonE6 - prevLon);
    prevLat = latE6;
    prevLon = lonE6;
  }
  return out;
}

function offsetLatLon(origin: LatLon, northM: number, eastM: number): LatLon {
  const lat = origin.lat + (northM / EARTH_RADIUS_M) * RAD_TO_DEG;
  const lon =
    origin.lon + (eastM / (EARTH_RADIUS_M * Math.cos(origin.lat * DEG_TO_RAD))) * RAD_TO_DEG;
  return { lat, lon };
}

function makeWay(
  id: number,
  points: readonly LatLon[],
  overrides: Partial<Omit<TileWay, 'id' | 'g'>> = {},
): TileWay {
  return {
    id,
    c: overrides.c ?? 0,
    lnk: 0,
    o: overrides.o ?? 1,
    l: overrides.l ?? 0,
    b: 0,
    t: 0,
    ms: 100,
    n: 'Test Road',
    g: encodePolyline6(points),
    nx: [],
    pv: [],
  };
}

const dividedWays = [
  makeWay(1, [ORIGIN, offsetLatLon(ORIGIN, 2000, 0)], { o: 1, l: 0 }),
  makeWay(2, [offsetLatLon(ORIGIN, 2000, 18), offsetLatLon(ORIGIN, 0, 18)], { o: 1, l: 0 }),
  makeWay(3, [ORIGIN, offsetLatLon(ORIGIN, 2000, 0)], { o: 1, l: 1 }),
];

const index = createRoadIndex([
  RoadTile.parse({
    v: 1,
    gh5: 'tsyz8',
    built: '2026-12-18T06:00:00Z',
    osm: '2026-12-15T00:00:00Z',
    ways: dividedWays,
    stops: [],
  }),
]);
const follower = offsetLatLon(ORIGIN, 100, 0);
const snap = index.snapPoint(follower, 25).find((candidate) => candidate.match.way === 1);
if (!snap) throw new Error('follower did not snap');
const path = buildLookAheadPath(index, snap.match);

function decide(target: RelevanceTarget, speedMs: number) {
  return evaluateRelevance({
    target,
    path,
    index,
    speedMs,
    profile: 'CAR',
    inTestArea: false,
  });
}

describe('relevance property invariants', () => {
  it('FR-RLY-06 property 1: a hazard on the opposite direction of a divided road is never relevant', () => {
    void fc.assert(
      fc.property(fc.double({ min: 150, max: 900, noNaN: true }), (northM) => {
        const pos = offsetLatLon(ORIGIN, northM, 18);
        const decision = decide(
          {
            lat: pos.lat,
            lon: pos.lon,
            way: 2,
            dir: 1,
            layer: 0,
            cls: 'motorway',
            hdg: 180,
            lvl: 'RED',
            oneway: 1,
          },
          kmhToMs(80),
        );
        expect(decision.relevant).toBe(false);
      }),
      { seed: SEED, numRuns: 40 },
    );
  });

  it('FR-RLY-08 property 2: a hazard behind the follower is never relevant', () => {
    void fc.assert(
      fc.property(fc.double({ min: 0, max: 90, noNaN: true }), (northM) => {
        const pos = offsetLatLon(ORIGIN, northM, 0);
        const decision = decide(
          {
            lat: pos.lat,
            lon: pos.lon,
            way: 1,
            dir: 1,
            layer: 0,
            cls: 'motorway',
            hdg: 0,
            lvl: 'RED_PLUS',
            oneway: 1,
          },
          kmhToMs(80),
        );
        expect(decision.relevant).toBe(false);
      }),
      { seed: SEED, numRuns: 40 },
    );
  });

  it('FR-CTX-05 property 3: a hazard on a different layer is never relevant', () => {
    void fc.assert(
      fc.property(fc.double({ min: 150, max: 900, noNaN: true }), (northM) => {
        const pos = offsetLatLon(ORIGIN, northM, 0);
        const decision = decide(
          {
            lat: pos.lat,
            lon: pos.lon,
            way: 3,
            dir: 1,
            layer: 1,
            cls: 'motorway',
            hdg: 0,
            lvl: 'RED_PLUS',
            oneway: 1,
          },
          kmhToMs(80),
        );
        expect(decision.relevant).toBe(false);
      }),
      { seed: SEED, numRuns: 40 },
    );
  });

  it('FR-RLY-07 property 4: warning distance never decreases as speed increases, and never exceeds 3 km', () => {
    const levels: readonly AlertLevel[] = ['AMBER', 'RED', 'RED_PLUS'];
    void fc.assert(
      fc.property(
        fc.double({ min: 0, max: 60, noNaN: true }),
        fc.double({ min: 0, max: 40, noNaN: true }),
        fc.constantFrom(...levels),
        (speedMs, extraMs, level) => {
          const slower = warningDistanceM(speedMs, 'CAR', level);
          const faster = warningDistanceM(speedMs + extraMs, 'CAR', level);
          expect(faster).toBeGreaterThanOrEqual(slower);
          expect(faster).toBeLessThanOrEqual(config.rel.maxDistM);
        },
      ),
      { seed: SEED, numRuns: 80 },
    );
  });
});
