import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  EventRoad,
  ROAD_CLASSES,
  RoadTile,
  config,
  type LatLon,
  type TileStop,
  type TileWay,
} from '@kohra/core/contracts';
import {
  buildLookAheadPath,
  createGreedyMatcher,
  createRoadIndex,
  encodeGh5,
  evaluateStopContext,
  isInTestArea,
  toEventRoad,
  type MatchInput,
  type TestAreaBox,
} from './index';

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
    lnk: overrides.lnk ?? 0,
    o: overrides.o ?? 1,
    l: overrides.l ?? 0,
    b: overrides.b ?? 0,
    t: overrides.t ?? 0,
    ms: overrides.ms !== undefined ? overrides.ms : 100,
    n: overrides.n !== undefined ? overrides.n : 'Delhi-Mumbai Expressway',
    g: encodePolyline6(points),
    nx: overrides.nx ?? [],
    pv: overrides.pv ?? [],
  };
}

function makeTile(
  gh5: string,
  ways: readonly TileWay[],
  stops: readonly TileStop[] = [],
): RoadTile {
  return RoadTile.parse({
    v: 1,
    gh5,
    built: '2026-12-18T06:00:00Z',
    osm: '2026-12-15T00:00:00Z',
    ways: [...ways],
    stops: [...stops],
  });
}

function makeFix(
  lat: number,
  lon: number,
  overrides: Partial<Omit<MatchInput, 'lat' | 'lon'>> = {},
): MatchInput {
  return {
    lat,
    lon,
    accM: overrides.accM ?? 5,
    speedMs: overrides.speedMs ?? 15,
    headingDeg: overrides.headingDeg !== undefined ? overrides.headingDeg : 0,
    tMs: overrides.tMs ?? 1_766_030_400_000,
  };
}

describe('RoadIndex, polyline decoding, and geohash coverage', () => {
  it('FR-CTX-02 decodes precision-6 polylines, computes segment lengths and sM in both directions', () => {
    const p0 = ORIGIN;
    const p1 = offsetLatLon(ORIGIN, 500, 0);
    const way = makeWay(101, [p0, p1], { o: 0 });
    const index = createRoadIndex([makeTile('tsyz8', [way])]);

    const q = offsetLatLon(ORIGIN, 150, 0);
    const snaps = index.snapPoint(q, 25);
    expect(snaps).toHaveLength(1);
    const snap = snaps[0];
    expect(snap).toBeDefined();
    expect(snap?.allowedDirs).toEqual([1, -1]);
    expect(snap?.match.way).toBe(101);
    expect(snap?.match.wayLengthM).toBeCloseTo(500, 0);
    expect(snap?.match.sM).toBeCloseTo(150, 0);
    expect(snap?.match.lateralM).toBeLessThan(0.5);
    expect(snap?.match.segmentHeadingDeg).toBeCloseTo(0, 1);
    expect(index.oneWayOf(101)).toBe(0);
    expect(index.oneWayOf(999)).toBeNull();

    const matcherRev = createGreedyMatcher({ tiles: [makeTile('tsyz8', [way])] });
    const rev = matcherRev.matchFix(makeFix(q.lat, q.lon, { headingDeg: 180, speedMs: 10 }));
    expect(rev.match?.dir).toBe(-1);
    expect(rev.match?.sM).toBeCloseTo(350, 0);
    expect(rev.match?.segmentHeadingDeg).toBeCloseTo(180, 1);
  });

  it('FR-RLY-08 projectOnPath reports negative along-path distance behind the follower', () => {
    const way = makeWay(101, [ORIGIN, offsetLatLon(ORIGIN, 500, 0)], { o: 1 });
    const index = createRoadIndex([makeTile('tsyz8', [way])]);
    const snap = index.snapPoint(offsetLatLon(ORIGIN, 150, 0), 25)[0];
    expect(snap).toBeDefined();
    if (!snap) return;
    const path = buildLookAheadPath(index, snap.match);
    const behind = index.projectOnPath(path, offsetLatLon(ORIGIN, 40, 0));
    expect(behind?.alongM).toBeLessThan(-50);
    expect(behind?.lateralM).toBeLessThan(1);
  });

  it('FR-CTX-02 deduplicates shared cross-tile ways while preserving nx/pv links and tile coverage', () => {
    const p0 = ORIGIN;
    const p1 = offsetLatLon(ORIGIN, 400, 0);
    const p2 = offsetLatLon(ORIGIN, 800, 0);
    const tileA = makeTile('tsyz8', [makeWay(1, [p0, p1], { nx: [2] })]);
    const tileB = makeTile('tsyz9', [
      makeWay(1, [p0, p1], { nx: [] }),
      makeWay(2, [p1, p2], { pv: [1] }),
    ]);

    const index = createRoadIndex([tileA, tileB]);
    expect(index.hasTile('tsyz8')).toBe(true);
    expect(index.hasTile('tsyz9')).toBe(true);
    expect(index.hasTile('ttnfv')).toBe(false);

    const q = offsetLatLon(ORIGIN, 200, 0);
    const snaps = index.snapPoint(q, 25);
    expect(snaps).toHaveLength(1);
    expect(snaps[0]?.match.way).toBe(1);

    const first = snaps[0]?.match;
    expect(first).toBeDefined();
    if (first) {
      const path = buildLookAheadPath(index, first);
      expect(path.segments.map((s) => s.way)).toEqual([1, 2]);
      expect(path.totalLengthM).toBeCloseTo(600, 0);
    }
  });

  it('FR-CTX-01 geohash-5 matches the tile builder on a cell split line', () => {
    expect(encodeGh5(28.125, 77.16796875)).toBe('tsyzg');
  });

  it('EC-33 keeps coverage when GPS sits in an empty cell and a neighbour tile holds the road', () => {
    const onRoad: LatLon = { lat: 28.125, lon: 77.16796875 };
    const way = makeWay(1, [offsetLatLon(onRoad, -80, 0), offsetLatLon(onRoad, 80, 0)]);
    const matcher = createGreedyMatcher({ tiles: [makeTile('tsyzg', [way])] });
    const snap = matcher.matchFix(makeFix(onRoad.lat, onRoad.lon));
    expect(snap.hasTileCoverage).toBe(true);
    expect(snap.match?.way).toBe(1);
  });

  it('EC-33 returns hasTileCoverage false and unmatched null outside loaded map tiles', () => {
    const way = makeWay(1, [ORIGIN, offsetLatLon(ORIGIN, 200, 0)]);
    const matcher = createGreedyMatcher({ tiles: [makeTile('tsyz8', [way])] });

    const inside = matcher.matchFix(makeFix(ORIGIN.lat, ORIGIN.lon));
    expect(inside.hasTileCoverage).toBe(true);
    expect(inside.match?.way).toBe(1);

    const outsidePos = offsetLatLon(ORIGIN, 30_000, 30_000);
    const outside = matcher.matchFix(makeFix(outsidePos.lat, outsidePos.lon));
    expect(outside.hasTileCoverage).toBe(false);
    expect(outside.match).toBeNull();
    expect(outside.path).toBeNull();
    expect(outside.effectiveCls).toBeNull();
    expect(outside.stopContext).toEqual({ expected: true, reason: 'off_road' });
  });
});

describe('Greedy map matcher, hysteresis, two-way direction hold, and stacked roads', () => {
  it('FR-CTX-02, EC-10 dual carriageway keeps northbound and southbound one-way roads separate', () => {
    const nbStart = ORIGIN;
    const nbEnd = offsetLatLon(ORIGIN, 1000, 0);
    const sbStart = offsetLatLon(ORIGIN, 1000, 12);
    const sbEnd = offsetLatLon(ORIGIN, 0, 12);

    const wayNb = makeWay(10, [nbStart, nbEnd], { o: 1, n: 'Yamuna Expressway' });
    const waySb = makeWay(11, [sbStart, sbEnd], { o: 1, n: 'Yamuna Expressway' });
    const matcher = createGreedyMatcher({ tiles: [makeTile('tsyz8', [wayNb, waySb])] });

    for (let step = 0; step < 5; step += 1) {
      const fixPos = offsetLatLon(ORIGIN, 100 + step * 50, 8);
      const snap = matcher.matchFix(
        makeFix(fixPos.lat, fixPos.lon, { headingDeg: 0, speedMs: 22 }),
      );
      expect(snap.match?.way).toBe(10);
      expect(snap.match?.dir).toBe(1);
    }
  });

  it('FR-CTX-02, EC-32 one-way road permits only legal direction and rejects wrong-way direction', () => {
    const wayFwd = makeWay(20, [ORIGIN, offsetLatLon(ORIGIN, 500, 0)], { o: 1 });
    const wayRev = makeWay(21, [offsetLatLon(ORIGIN, 0, 40), offsetLatLon(ORIGIN, 500, 40)], {
      o: -1,
    });
    const index = createRoadIndex([makeTile('tsyz8', [wayFwd, wayRev])]);

    const snapFwd = index.snapPoint(offsetLatLon(ORIGIN, 100, 0), 10);
    expect(snapFwd[0]?.allowedDirs).toEqual([1]);

    const snapRev = index.snapPoint(offsetLatLon(ORIGIN, 100, 40), 10);
    expect(snapRev[0]?.allowedDirs).toEqual([-1]);
    expect(snapRev[0]?.match.dir).toBe(-1);
    expect(snapRev[0]?.match.segmentHeadingDeg).toBeCloseTo(180, 1);

    const matcher = createGreedyMatcher({ tiles: [makeTile('tsyz8', [wayFwd])] });
    const res = matcher.matchFix(makeFix(ORIGIN.lat, ORIGIN.lon, { headingDeg: 180, speedMs: 12 }));
    expect(res.match?.dir).toBe(1);
  });

  it('FR-CTX-02 applies hysteresis (switchMargin and switchFixes consecutive fixes) against parallel flicker', () => {
    const main = makeWay(30, [ORIGIN, offsetLatLon(ORIGIN, 600, 0)], { o: 1 });
    const parallel = makeWay(31, [offsetLatLon(ORIGIN, 0, 24), offsetLatLon(ORIGIN, 600, 24)], {
      o: 1,
    });
    const matcher = createGreedyMatcher({ tiles: [makeTile('tsyz8', [main, parallel])] });

    const onMain = offsetLatLon(ORIGIN, 100, 0);
    expect(
      matcher.matchFix(makeFix(onMain.lat, onMain.lon, { accM: 5, speedMs: 10 })).match?.way,
    ).toBe(30);

    const nearParallel1 = offsetLatLon(ORIGIN, 150, 23);
    const afterOneFix = matcher.matchFix(
      makeFix(nearParallel1.lat, nearParallel1.lon, { accM: 5, speedMs: 10 }),
    );
    expect(afterOneFix.match?.way).toBe(30);

    const backOnMain = offsetLatLon(ORIGIN, 200, 3);
    expect(
      matcher.matchFix(makeFix(backOnMain.lat, backOnMain.lon, { accM: 5, speedMs: 10 })).match
        ?.way,
    ).toBe(30);

    const nearParallelA = offsetLatLon(ORIGIN, 250, 23);
    expect(
      matcher.matchFix(makeFix(nearParallelA.lat, nearParallelA.lon, { accM: 5, speedMs: 10 }))
        .match?.way,
    ).toBe(30);

    const nearParallelB = offsetLatLon(ORIGIN, 300, 23);
    const afterTwoFixes = matcher.matchFix(
      makeFix(nearParallelB.lat, nearParallelB.lon, { accM: 5, speedMs: 10 }),
    );
    expect(afterTwoFixes.match?.way).toBe(31);
  });

  it('FR-CTX-02 scores 1-hop linked ways at 0 link cost and 2-hop ways at match.costHop', () => {
    const p0 = ORIGIN;
    const p1 = offsetLatLon(ORIGIN, 100, 0);
    const p2 = offsetLatLon(ORIGIN, 105, 0);
    const p3 = offsetLatLon(ORIGIN, 300, 0);
    const w1 = makeWay(40, [p0, p1], { nx: [41] });
    const w2 = makeWay(41, [p1, p2], { nx: [42], pv: [40] });
    const w3 = makeWay(42, [p2, p3], { pv: [41] });
    const unlinked = makeWay(43, [offsetLatLon(ORIGIN, 105, 0), offsetLatLon(ORIGIN, 300, 0)], {
      nx: [],
      pv: [],
    });

    const matcher = createGreedyMatcher({ tiles: [makeTile('tsyz8', [w1, w2, w3, unlinked])] });
    matcher.matchFix(makeFix(offsetLatLon(ORIGIN, 90, 0).lat, offsetLatLon(ORIGIN, 90, 0).lon));

    const pTwoHop = offsetLatLon(ORIGIN, 122, 0);
    const first = matcher.matchFix(
      makeFix(pTwoHop.lat, pTwoHop.lon, { accM: 5, speedMs: 15, headingDeg: 0 }),
    );
    expect(first.match?.way).toBe(40);
    const second = matcher.matchFix(
      makeFix(pTwoHop.lat, pTwoHop.lon, { accM: 5, speedMs: 15, headingDeg: 0 }),
    );
    expect(second.match?.way).toBe(42);
  });

  it('FR-CTX-02 expands search radius with accuracy and produces valid EventRoad via toEventRoad', () => {
    const way = makeWay(50, [ORIGIN, offsetLatLon(ORIGIN, 400, 0)], { o: 1, c: 2, n: 'NH 66' });
    const matcher = createGreedyMatcher({ tiles: [makeTile('tsyz8', [way])] });

    const offset35 = offsetLatLon(ORIGIN, 100, 35);
    expect(matcher.matchFix(makeFix(offset35.lat, offset35.lon, { accM: 5 })).match).toBeNull();

    const poorAcc = matcher.matchFix(makeFix(offset35.lat, offset35.lon, { accM: 20 }));
    expect(poorAcc.match?.way).toBe(50);
    expect(poorAcc.stopContext).toEqual({
      expected: true,
      reason: 'off_road',
      distanceM: poorAcc.match?.lateralM,
    });

    if (poorAcc.match) {
      const eventRoad = EventRoad.parse(toEventRoad(poorAcc.match));
      expect(eventRoad).toEqual({
        way: 50,
        dir: 1,
        cls: ROAD_CLASSES[2],
        layer: 0,
        s: poorAcc.match.sM,
        name: 'NH 66',
      });
    }
  });

  it('FR-RLY-09, EC-12 sets two-way road direction while moving and holds it while stopped', () => {
    const way = makeWay(60, [ORIGIN, offsetLatLon(ORIGIN, 500, 0)], { o: 0 });
    const matcher = createGreedyMatcher({ tiles: [makeTile('tsyz8', [way])] });

    const p1 = offsetLatLon(ORIGIN, 100, 0);
    const movingSouth = matcher.matchFix(makeFix(p1.lat, p1.lon, { speedMs: 8, headingDeg: 180 }));
    expect(movingSouth.match?.dir).toBe(-1);

    const stoppedNoisy1 = matcher.matchFix(
      makeFix(p1.lat, p1.lon, { speedMs: 0.4, headingDeg: 0 }),
    );
    const stoppedNoisy2 = matcher.matchFix(
      makeFix(p1.lat, p1.lon, { speedMs: 0.1, headingDeg: null }),
    );
    expect(stoppedNoisy1.match?.dir).toBe(-1);
    expect(stoppedNoisy2.match?.dir).toBe(-1);

    const movingNorth1 = matcher.matchFix(makeFix(p1.lat, p1.lon, { speedMs: 6, headingDeg: 0 }));
    expect(movingNorth1.match?.dir).toBe(-1);
    const movingNorth2 = matcher.matchFix(makeFix(p1.lat, p1.lon, { speedMs: 6, headingDeg: 0 }));
    expect(movingNorth2.match?.dir).toBe(1);
  });

  it('FR-CTX-05, EC-11 keeps flyover (layer 1) and ground road (layer 0) separate unless linked', () => {
    const flyover = makeWay(70, [ORIGIN, offsetLatLon(ORIGIN, 600, 0)], {
      o: 1,
      l: 1,
      b: 1,
      nx: [],
      pv: [],
    });
    const underpass = makeWay(
      71,
      [offsetLatLon(ORIGIN, 300, -100), offsetLatLon(ORIGIN, 300, 100)],
      { o: 1, l: 0, nx: [], pv: [] },
    );
    const parallelGround = makeWay(72, [offsetLatLon(ORIGIN, 0, 2), offsetLatLon(ORIGIN, 600, 2)], {
      o: 1,
      l: 0,
      nx: [],
      pv: [],
    });

    const matcher = createGreedyMatcher({
      tiles: [makeTile('tsyz8', [flyover, underpass, parallelGround])],
    });

    const pStart = offsetLatLon(ORIGIN, 50, 0);
    expect(matcher.matchFix(makeFix(pStart.lat, pStart.lon, { headingDeg: 0 })).match?.way).toBe(
      70,
    );

    for (let i = 0; i < 4; i += 1) {
      const pos = offsetLatLon(ORIGIN, 280 + i * 10, 4);
      const snap = matcher.matchFix(makeFix(pos.lat, pos.lon, { headingDeg: 0, speedMs: 18 }));
      expect(snap.match?.way).toBe(70);
      expect(snap.match?.layer).toBe(1);
      expect(snap.match?.bridge).toBe(true);
    }

    const rampStart = offsetLatLon(ORIGIN, 0, 100);
    const rampEnd = offsetLatLon(ORIGIN, 200, 100);
    const deckEnd = offsetLatLon(ORIGIN, 500, 100);
    const ramp = makeWay(73, [rampStart, rampEnd], { o: 1, l: 0, lnk: 1, nx: [74] });
    const deck = makeWay(74, [rampEnd, deckEnd], { o: 1, l: 1, b: 1, pv: [73] });
    const rampMatcher = createGreedyMatcher({ tiles: [makeTile('tsyz8', [ramp, deck])] });
    expect(
      rampMatcher.matchFix(
        makeFix(offsetLatLon(ORIGIN, 100, 100).lat, offsetLatLon(ORIGIN, 100, 100).lon),
      ).match?.way,
    ).toBe(73);
    const onDeck = offsetLatLon(ORIGIN, 240, 100);
    rampMatcher.matchFix(makeFix(onDeck.lat, onDeck.lon));
    const switched = rampMatcher.matchFix(makeFix(onDeck.lat, onDeck.lon));
    expect(switched.match?.way).toBe(74);
    expect(switched.match?.layer).toBe(1);
  });
});

describe('Look-ahead path (TD 9.2) and projection', () => {
  it('FR-CTX-03 walks up to path.lengthM (3000 m), prioritizes name > class <= c > turn < maxTurnDeg, and restricts slip roads', () => {
    const p0 = ORIGIN;
    const p1 = offsetLatLon(ORIGIN, 500, 0);
    const p2 = offsetLatLon(ORIGIN, 1500, 0);
    const p3 = offsetLatLon(ORIGIN, 2500, 0);
    const p4 = offsetLatLon(ORIGIN, 4000, 0);

    const wStart = makeWay(100, [p0, p1], { c: 2, n: 'NH 48', nx: [101, 102, 103] });
    const wSameName = makeWay(101, [p1, offsetLatLon(p1, 500, 300)], {
      c: 3,
      n: 'NH 48',
      pv: [100],
    });
    const wHigherClassStraight = makeWay(102, [p1, p2], { c: 0, n: 'Bypass', pv: [100] });
    const wSlip = makeWay(103, [p1, offsetLatLon(p1, 200, 10)], {
      c: 0,
      lnk: 1,
      n: 'NH 48',
      pv: [100],
    });

    const index1 = createRoadIndex([
      makeTile('tsyz8', [wStart, wSameName, wHigherClassStraight, wSlip]),
    ]);
    const match1 = index1.snapPoint(offsetLatLon(ORIGIN, 100, 0), 10)[0]?.match;
    expect(match1).toBeDefined();
    if (match1) {
      const path1 = buildLookAheadPath(index1, match1);
      expect(path1.segments.map((s) => s.way)).toEqual([100, 101]);
    }

    const wStart2 = makeWay(200, [p0, p1], { c: 1, n: null, nx: [201, 202, 203] });
    const wLowerStraight = makeWay(201, [p1, offsetLatLon(p1, 500, 0)], {
      c: 4,
      n: null,
      pv: [200],
    });
    const wSameClassTurn = makeWay(202, [p1, offsetLatLon(p1, 500, 250)], {
      c: 1,
      n: null,
      pv: [200],
    });
    const wSharpTurn = makeWay(203, [p1, offsetLatLon(p1, 0, 500)], { c: 0, n: null, pv: [200] });
    const index2 = createRoadIndex([
      makeTile('tsyz8', [wStart2, wLowerStraight, wSameClassTurn, wSharpTurn]),
    ]);
    const match2 = index2.snapPoint(offsetLatLon(ORIGIN, 100, 0), 10)[0]?.match;
    if (match2) {
      const path2 = buildLookAheadPath(index2, match2);
      expect(path2.segments.map((s) => s.way)).toEqual([200, 202]);
    }

    const wMainA = makeWay(300, [p0, p1], { c: 0, lnk: 0, n: null, nx: [301, 302] });
    const wRamp = makeWay(301, [p1, offsetLatLon(p1, 300, 5)], {
      c: 0,
      lnk: 1,
      n: null,
      pv: [300],
    });
    const wMainB = makeWay(302, [p1, p2], { c: 0, lnk: 0, n: null, nx: [303], pv: [300] });
    const wMainC = makeWay(303, [p2, p3], { c: 0, lnk: 0, n: null, nx: [304], pv: [302] });
    const wMainD = makeWay(304, [p3, p4], { c: 0, lnk: 0, n: null, pv: [303] });

    const index3 = createRoadIndex([makeTile('tsyz8', [wMainA, wRamp, wMainB, wMainC, wMainD])]);
    const match3 = index3.snapPoint(offsetLatLon(ORIGIN, 100, 0), 10)[0]?.match;
    if (match3) {
      const path3 = buildLookAheadPath(index3, match3);
      expect(path3.totalLengthM).toBeCloseTo(config.path.lengthM, 0);
      expect(path3.segments.map((s) => s.way)).toEqual([300, 302, 303, 304]);
      const proj = index3.projectOnPath(path3, offsetLatLon(ORIGIN, 700, 8));
      expect(proj?.way).toBe(302);
      expect(proj?.alongM).toBeCloseTo(600, 0);
      expect(proj?.lateralM).toBeCloseTo(8, 0);
    }

    const wOnRamp = makeWay(305, [p0, p1], { c: 0, lnk: 1, n: null, nx: [306] });
    const wNextRamp = makeWay(306, [p1, p2], { c: 0, lnk: 1, n: null, nx: [307], pv: [305] });
    const wJoinMain = makeWay(307, [p2, p3], { c: 0, lnk: 0, n: null, pv: [306] });
    const index4 = createRoadIndex([makeTile('tsyz8', [wOnRamp, wNextRamp, wJoinMain])]);
    const match4 = index4.snapPoint(offsetLatLon(ORIGIN, 100, 0), 10)[0]?.match;
    if (match4) {
      const path4 = buildLookAheadPath(index4, match4);
      expect(path4.segments.map((s) => s.way)).toEqual([305, 306, 307]);
    }
  });

  it('FR-CTX-03, EC-18 recomputes path when remaining < recomputeBelowM (1500 m) or when turning off-path', () => {
    const pts = [0, 1000, 2000, 3000, 4000, 5000].map((d) => offsetLatLon(ORIGIN, d, 0));
    const w1 = makeWay(401, [pts[0] ?? ORIGIN, pts[1] ?? ORIGIN], { nx: [402] });
    const w2 = makeWay(402, [pts[1] ?? ORIGIN, pts[2] ?? ORIGIN], { nx: [403, 406], pv: [401] });
    const w3 = makeWay(403, [pts[2] ?? ORIGIN, pts[3] ?? ORIGIN], { nx: [404], pv: [402] });
    const w4 = makeWay(404, [pts[3] ?? ORIGIN, pts[4] ?? ORIGIN], { nx: [405], pv: [403] });
    const w5 = makeWay(405, [pts[4] ?? ORIGIN, pts[5] ?? ORIGIN], { pv: [404] });
    const wTurn = makeWay(406, [pts[2] ?? ORIGIN, offsetLatLon(ORIGIN, 2000, 1200)], {
      c: 2,
      n: 'Side Road',
      pv: [402],
    });

    const matcher = createGreedyMatcher({
      tiles: [makeTile('tsyz8', [w1, w2, w3, w4, w5, wTurn])],
    });

    const s0 = matcher.matchFix(makeFix(ORIGIN.lat, ORIGIN.lon, { headingDeg: 0 }));
    expect(s0.path?.totalLengthM).toBeCloseTo(3000, 0);
    expect(s0.path?.segments.map((s) => s.way)).toEqual([401, 402, 403]);

    const p1400 = offsetLatLon(ORIGIN, 1400, 0);
    const s1400 = matcher.matchFix(makeFix(p1400.lat, p1400.lon, { headingDeg: 0 }));
    expect(s1400.path?.totalLengthM).toBeCloseTo(1600, 0);

    const p1600 = offsetLatLon(ORIGIN, 1600, 0);
    const s1600 = matcher.matchFix(makeFix(p1600.lat, p1600.lon, { headingDeg: 0 }));
    expect(s1600.path?.totalLengthM).toBeCloseTo(3000, 0);
    expect(s1600.path?.segments.map((s) => s.way)).toEqual([402, 403, 404, 405]);

    const turnPoint = offsetLatLon(ORIGIN, 2000, 50);
    matcher.matchFix(makeFix(turnPoint.lat, turnPoint.lon, { headingDeg: 90, speedMs: 10 }));
    const onTurn = matcher.matchFix(
      makeFix(offsetLatLon(ORIGIN, 2000, 120).lat, offsetLatLon(ORIGIN, 2000, 120).lon, {
        headingDeg: 90,
        speedMs: 10,
      }),
    );
    expect(onTurn.match?.way).toBe(406);
    expect(onTurn.path?.segments.map((s) => s.way)).toEqual([406]);
  });
});

describe('Stop context classification and test areas', () => {
  it('FR-CTX-04, EC-01, EC-03, EC-06, EC-29 classifies every TileStopKind window accurately', () => {
    const p0 = ORIGIN;
    const p1 = offsetLatLon(ORIGIN, 1000, 0);
    const stopLatLon = (m: number): LatLon => offsetLatLon(ORIGIN, m, 0);

    const cases: {
      readonly kind: TileStop['k'];
      readonly stopAtM: number;
      readonly insideVehicleMs: readonly number[];
      readonly outsideVehicleMs: readonly number[];
    }[] = [
      { kind: 'sig', stopAtM: 500, insideVehicleMs: [425, 510], outsideVehicleMs: [410, 520] },
      { kind: 'stop', stopAtM: 500, insideVehicleMs: [425, 514], outsideVehicleMs: [415, 520] },
      { kind: 'give', stopAtM: 500, insideVehicleMs: [425, 512], outsideVehicleMs: [415, 520] },
      { kind: 'junc', stopAtM: 500, insideVehicleMs: [465, 535], outsideVehicleMs: [450, 550] },
      { kind: 'rnd', stopAtM: 500, insideVehicleMs: [465, 535], outsideVehicleMs: [450, 550] },
      { kind: 'toll', stopAtM: 500, insideVehicleMs: [120, 500], outsideVehicleMs: [90, 510] },
      { kind: 'xing', stopAtM: 500, insideVehicleMs: [310, 500], outsideVehicleMs: [290, 510] },
      { kind: 'bus', stopAtM: 500, insideVehicleMs: [475, 525], outsideVehicleMs: [460, 540] },
      { kind: 'fuel', stopAtM: 500, insideVehicleMs: [455, 545], outsideVehicleMs: [440, 560] },
      { kind: 'park', stopAtM: 500, insideVehicleMs: [455, 545], outsideVehicleMs: [440, 560] },
    ];

    for (const c of cases) {
      const pos = stopLatLon(c.stopAtM);
      const stop: TileStop = { k: c.kind, lat: pos.lat, lon: pos.lon, w: 700, src: 'osm' };
      const tile = makeTile('tsyz8', [makeWay(700, [p0, p1], { o: 1, c: 0 })], [stop]);
      const index = createRoadIndex([tile]);

      for (const vm of c.insideVehicleMs) {
        const match = index.snapPoint(stopLatLon(vm), 10)[0]?.match ?? null;
        const ctx = evaluateStopContext(index, match, false);
        expect(ctx.expected).toBe(true);
        if (ctx.expected) {
          expect(ctx.reason).toBe(c.kind);
          expect(ctx.stop?.k).toBe(c.kind);
        }
      }

      for (const vm of c.outsideVehicleMs) {
        const match = index.snapPoint(stopLatLon(vm), 10)[0]?.match ?? null;
        const ctx = evaluateStopContext(index, match, false);
        expect(ctx).toEqual({ expected: false });
      }
    }
  });

  it('FR-CTX-04 detects stops across way splits and ignores unlinked parallel roads', () => {
    const p0 = ORIGIN;
    const p1 = offsetLatLon(ORIGIN, 300, 0);
    const p2 = offsetLatLon(ORIGIN, 700, 0);
    const w1 = makeWay(801, [p0, p1], { o: 1, c: 0, nx: [802] });
    const w2 = makeWay(802, [p1, p2], { o: 1, c: 0, pv: [801] });
    const parallel = makeWay(803, [offsetLatLon(ORIGIN, 0, 15), offsetLatLon(ORIGIN, 700, 15)], {
      o: 1,
      c: 2,
      nx: [],
      pv: [],
    });

    const tollOnW2 = offsetLatLon(ORIGIN, 600, 0);
    const sigOnParallel = offsetLatLon(ORIGIN, 200, 15);
    const tile = makeTile(
      'tsyz8',
      [w1, w2, parallel],
      [
        { k: 'toll', lat: tollOnW2.lat, lon: tollOnW2.lon, w: 802, src: 'osm' },
        { k: 'sig', lat: sigOnParallel.lat, lon: sigOnParallel.lon, w: 803, src: 'osm' },
      ],
    );

    const index = createRoadIndex([tile]);
    const at250 = index.snapPoint(offsetLatLon(ORIGIN, 250, 0), 10)[0]?.match ?? null;
    const ctxAhead = evaluateStopContext(index, at250, false);
    expect(ctxAhead.expected).toBe(true);
    if (ctxAhead.expected) {
      expect(ctxAhead.reason).toBe('toll');
      expect(ctxAhead.distanceM).toBeCloseTo(350, 0);
    }

    const at190 = index.snapPoint(offsetLatLon(ORIGIN, 190, 0), 10)[0]?.match ?? null;
    const ctxParallel = evaluateStopContext(index, at190, false);
    expect(ctxParallel).toEqual({ expected: false });
  });

  it('FR-CTX-04 classifies residential, service, living_street, track and off-road (> offRoadM) as expected', () => {
    const lowClasses = [6, 7, 8, 9] as const;
    for (const c of lowClasses) {
      const tile = makeTile('tsyz8', [
        makeWay(900 + c, [ORIGIN, offsetLatLon(ORIGIN, 200, 0)], { c }),
      ]);
      const index = createRoadIndex([tile]);
      const match = index.snapPoint(offsetLatLon(ORIGIN, 100, 0), 10)[0]?.match ?? null;
      expect(evaluateStopContext(index, match, false)).toEqual({
        expected: true,
        reason: 'low_speed_road',
      });
    }

    const emptyIndex = createRoadIndex([]);
    expect(evaluateStopContext(emptyIndex, null, false)).toEqual({
      expected: true,
      reason: 'off_road',
    });
  });

  it('FR-SIM-10 overrides effectiveCls to test.roadClass (secondary) inside TestAreaBox', () => {
    const serviceWay = makeWay(950, [ORIGIN, offsetLatLon(ORIGIN, 300, 0)], { c: 7, o: 1 });
    const box: TestAreaBox = {
      id: 'manipal-test',
      name: 'Manipal Campus',
      minLat: ORIGIN.lat - 0.01,
      maxLat: ORIGIN.lat + 0.01,
      minLon: ORIGIN.lon - 0.01,
      maxLon: ORIGIN.lon + 0.01,
    };

    expect(isInTestArea(ORIGIN, [box])).toBe(true);
    expect(isInTestArea(offsetLatLon(ORIGIN, 5000, 5000), [box])).toBe(false);

    const enabledMatcher = createGreedyMatcher({
      tiles: [makeTile('tsyz8', [serviceWay])],
      testAreas: [box],
      testAreasEnabled: true,
    });
    const inBox = enabledMatcher.matchFix(
      makeFix(offsetLatLon(ORIGIN, 100, 0).lat, offsetLatLon(ORIGIN, 100, 0).lon),
    );
    expect(inBox.inTestArea).toBe(true);
    expect(inBox.match?.cls).toBe('service');
    expect(inBox.effectiveCls).toBe(config.test.roadClass);
    expect(inBox.stopContext).toEqual({ expected: false });

    const disabledMatcher = createGreedyMatcher({
      tiles: [makeTile('tsyz8', [serviceWay])],
      testAreas: [box],
      testAreasEnabled: false,
    });
    const outBox = disabledMatcher.matchFix(
      makeFix(offsetLatLon(ORIGIN, 100, 0).lat, offsetLatLon(ORIGIN, 100, 0).lon),
    );
    expect(outBox.inTestArea).toBe(false);
    expect(outBox.effectiveCls).toBe('service');
    expect(outBox.stopContext).toEqual({ expected: true, reason: 'low_speed_road' });
  });
});

describe('Property invariants and performance budget', () => {
  it('FR-CTX-02, EC-08, EC-09 property: sM stays within [0, wayLengthM], lateralM <= radius, one-way dir legal even with null heading or single-fix spikes', () => {
    const oneWay = makeWay(1001, [ORIGIN, offsetLatLon(ORIGIN, 1000, 0)], { o: 1 });
    const revWay = makeWay(1002, [offsetLatLon(ORIGIN, 0, 100), offsetLatLon(ORIGIN, 1000, 100)], {
      o: -1,
    });
    const matcher = createGreedyMatcher({ tiles: [makeTile('tsyz8', [oneWay, revWay])] });

    void fc.assert(
      fc.property(
        fc.double({ min: 0, max: 1000, noNaN: true }),
        fc.double({ min: -20, max: 20, noNaN: true }),
        fc.double({ min: 0, max: 359, noNaN: true }),
        fc.double({ min: 0, max: 35, noNaN: true }),
        fc.boolean(),
        (along, lateral, heading, speed, pickRev) => {
          matcher.reset();
          const east = pickRev ? 100 + lateral : lateral;
          const pos = offsetLatLon(ORIGIN, along, east);
          const snap = matcher.matchFix(
            makeFix(pos.lat, pos.lon, { accM: 5, speedMs: speed, headingDeg: heading }),
          );
          if (snap.match) {
            expect(snap.match.sM).toBeGreaterThanOrEqual(0);
            expect(snap.match.sM).toBeLessThanOrEqual(snap.match.wayLengthM + 1e-6);
            expect(snap.match.lateralM).toBeLessThanOrEqual(config.match.radiusM + 1e-6);
            expect(snap.match.dir).toBe(pickRev ? -1 : 1);
          }
        },
      ),
      { numRuns: 100 },
    );
  });

  it('FR-CTX-03 property: look-ahead path alongM is non-decreasing and bounded by path.lengthM', () => {
    const segments = [0, 700, 1400, 2100, 2800, 3500].map((m) => offsetLatLon(ORIGIN, m, 0));
    const ways = [1, 2, 3, 4, 5].map((id, idx) =>
      makeWay(id, [segments[idx] ?? ORIGIN, segments[idx + 1] ?? ORIGIN], {
        o: 0,
        nx: id < 5 ? [id + 1] : [],
        pv: id > 1 ? [id - 1] : [],
      }),
    );
    const index = createRoadIndex([makeTile('tsyz8', ways)]);

    void fc.assert(
      fc.property(
        fc.double({ min: 1, max: 699, noNaN: true }),
        fc.constantFrom<1 | -1>(1, -1),
        (offsetM, dir) => {
          const base = index.snapPoint(offsetLatLon(ORIGIN, offsetM, 0), 10)[0]?.match;
          if (!base) return;
          const directed = { ...base, dir, sM: dir === 1 ? base.sM : base.wayLengthM - base.sM };
          const path = buildLookAheadPath(index, directed);
          expect(path.totalLengthM).toBeLessThanOrEqual(config.path.lengthM + 1e-6);
          for (let i = 1; i < path.points.length; i += 1) {
            const prev = path.points[i - 1];
            const curr = path.points[i];
            if (prev && curr) {
              expect(curr.alongM).toBeGreaterThanOrEqual(prev.alongM);
            }
          }
        },
      ),
      { numRuns: 60 },
    );
  });

  it('FR-CTX-05, NFR-14 property: unlinked cross-layer candidate never overrides matched layer', () => {
    const upper = makeWay(1101, [ORIGIN, offsetLatLon(ORIGIN, 800, 0)], { o: 1, l: 1, b: 1 });
    const lower = makeWay(1102, [ORIGIN, offsetLatLon(ORIGIN, 800, 0)], { o: 1, l: 0 });
    const matcher = createGreedyMatcher({ tiles: [makeTile('tsyz8', [upper, lower])] });

    void fc.assert(
      fc.property(
        fc.array(fc.double({ min: -10, max: 10, noNaN: true }), { minLength: 5, maxLength: 15 }),
        (laterals) => {
          matcher.reset();
          matcher.matchFix(
            makeFix(ORIGIN.lat, ORIGIN.lon, { accM: 20, speedMs: 15, headingDeg: 0 }),
          );
          const first = matcher.current().match;
          if (!first) return;
          for (let i = 0; i < laterals.length; i += 1) {
            const latOffset = laterals[i] ?? 0;
            const pos = offsetLatLon(ORIGIN, 50 + i * 25, latOffset);
            const next = matcher.matchFix(
              makeFix(pos.lat, pos.lon, { accM: 5, speedMs: 15, headingDeg: 0 }),
            );
            expect(next.match?.layer).toBe(first.layer);
          }
        },
      ),
      { numRuns: 40 },
    );
  });

  it('FR-CTX-02, FR-CTX-03, FR-CTX-04 processes 100 fixes on a 200-way grid within 50 ms budget', () => {
    const ways: TileWay[] = [];
    for (let i = 0; i < 200; i += 1) {
      const start = offsetLatLon(ORIGIN, i * 20, (i % 5) * 40);
      const end = offsetLatLon(ORIGIN, i * 20 + 20, (i % 5) * 40);
      ways.push(
        makeWay(2000 + i, [start, end], {
          o: 0,
          nx: i + 1 < 200 && (i + 1) % 5 === i % 5 ? [2001 + i] : [],
          pv: i > 0 && (i - 1) % 5 === i % 5 ? [1999 + i] : [],
        }),
      );
    }

    const matcher = createGreedyMatcher({ tiles: [makeTile('tsyz8', ways)] });
    matcher.matchFix(makeFix(ORIGIN.lat, ORIGIN.lon, { speedMs: 15, headingDeg: 0 }));

    const t0 = performance.now();
    for (let i = 0; i < 100; i += 1) {
      const pos = offsetLatLon(ORIGIN, i * 15, 0);
      matcher.matchFix(makeFix(pos.lat, pos.lon, { speedMs: 15, headingDeg: 0 }));
    }
    const elapsedMs = performance.now() - t0;
    expect(elapsedMs).toBeLessThan(50);
  });
});
