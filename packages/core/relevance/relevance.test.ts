import { describe, expect, it } from 'vitest';
import { RoadTile, config, type LatLon, type TileWay } from '@kohra/core/contracts';
import {
  buildLookAheadPath,
  createRoadIndex,
  type LookAheadPath,
  type RoadIndex,
} from '@kohra/core/match';
import { kmhToMs } from '@kohra/core/physics';
import {
  beepIntervalMs,
  evaluateRelevance,
  isDismissedBehind,
  isPlaceExpired,
  pickAlertCandidate,
  selectDistanceBucket,
  shouldMergeIntoPlace,
  stepAlertSchedule,
  stepFogHysteresis,
  stepSafeSpeedAdvice,
  warningDistanceM,
  type RelevanceTarget,
} from './index';

const EARTH_RADIUS_M = 6_371_008.8;
const DEG_TO_RAD = Math.PI / 180;
const RAD_TO_DEG = 180 / Math.PI;
const ORIGIN: LatLon = { lat: 28.07121, lon: 77.03452 };
const CRUISE_MS = kmhToMs(80);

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
    n: overrides.n !== undefined ? overrides.n : 'Test Road',
    g: encodePolyline6(points),
    nx: overrides.nx ?? [],
    pv: overrides.pv ?? [],
  };
}

function makeTile(ways: readonly TileWay[]): RoadTile {
  return RoadTile.parse({
    v: 1,
    gh5: 'tsyz8',
    built: '2026-12-18T06:00:00Z',
    osm: '2026-12-15T00:00:00Z',
    ways: [...ways],
    stops: [],
  });
}

interface Scene {
  readonly index: RoadIndex;
  readonly path: LookAheadPath;
}

function northboundScene(ways: readonly TileWay[], followerNorthM = 100, wayId = 1): Scene {
  const index = createRoadIndex([makeTile(ways)]);
  const follower = offsetLatLon(ORIGIN, followerNorthM, 0);
  const snap = index.snapPoint(follower, 25).find((candidate) => candidate.match.way === wayId);
  if (!snap) throw new Error('follower did not snap');
  return { index, path: buildLookAheadPath(index, snap.match) };
}

function targetAt(
  northM: number,
  eastM: number,
  overrides: Partial<RelevanceTarget> = {},
): RelevanceTarget {
  const pos = offsetLatLon(ORIGIN, northM, eastM);
  return {
    lat: pos.lat,
    lon: pos.lon,
    way: overrides.way !== undefined ? overrides.way : 1,
    dir: overrides.dir !== undefined ? overrides.dir : 1,
    layer: overrides.layer !== undefined ? overrides.layer : 0,
    cls: overrides.cls !== undefined ? overrides.cls : 'motorway',
    hdg: overrides.hdg !== undefined ? overrides.hdg : 0,
    lvl: overrides.lvl ?? 'RED',
    oneway: overrides.oneway !== undefined ? overrides.oneway : 1,
  };
}

function evaluate(scene: Scene, target: RelevanceTarget, speedMs = CRUISE_MS, inTestArea = false) {
  return evaluateRelevance({
    target,
    path: scene.path,
    index: scene.index,
    speedMs,
    profile: 'CAR',
    inTestArea,
  });
}

const straightMotorway = makeWay(1, [ORIGIN, offsetLatLon(ORIGIN, 2000, 0)], { o: 1, c: 0 });

describe('warning distance and buckets', () => {
  it('FR-RLY-07 car Red at 80 km/h starts at 556 m', () => {
    const dist = warningDistanceM(CRUISE_MS, 'CAR', 'RED');
    expect(Math.round(dist)).toBe(556);
    expect(warningDistanceM(0, 'CAR', 'RED')).toBe(config.rel.minDistM.RED);
    expect(warningDistanceM(kmhToMs(400), 'CAR', 'RED_PLUS')).toBe(config.rel.maxDistM);
    expect(warningDistanceM(CRUISE_MS, 'HEAVY', 'RED')).toBeGreaterThan(dist);
  });

  it('FR-ALR-03 uses the largest bucket at or below the distance', () => {
    expect(selectDistanceBucket(1200)).toBe(1000);
    expect(selectDistanceBucket(1000)).toBe(1000);
    expect(selectDistanceBucket(750)).toBe(500);
    expect(selectDistanceBucket(100)).toBe(100);
    expect(selectDistanceBucket(99)).toBeNull();
  });

  it('FR-ALR-04 beeps from 1/s at 500 m to 4/s at 100 m; Amber silent beyond 200 m', () => {
    expect(beepIntervalMs('RED', 500)).toBe(config.alert.beepMsAt500);
    expect(beepIntervalMs('RED', 100)).toBe(config.alert.beepMsAt100);
    expect(beepIntervalMs('RED', 50)).toBe(config.alert.beepMsAt100);
    expect(beepIntervalMs('RED', 300)).toBe(625);
    expect(beepIntervalMs('AMBER', 250)).toBeNull();
    expect(beepIntervalMs('AMBER', 200)).toBe(438);
  });
});

describe('path test', () => {
  const scene = northboundScene([straightMotorway]);

  it('FR-RLY-06 a hazard ahead on the same way, direction and layer is relevant', () => {
    const decision = evaluate(scene, targetAt(400, 0));
    expect(decision.relevant).toBe(true);
    expect(decision.alongM).toBeGreaterThan(250);
    expect(decision.alongM).toBeLessThan(350);
  });

  it('FR-RLY-06 opposite carriageway stays silent', () => {
    const divided = northboundScene([
      makeWay(1, [ORIGIN, offsetLatLon(ORIGIN, 2000, 0)], { o: 1, c: 0 }),
      makeWay(2, [offsetLatLon(ORIGIN, 2000, 18), offsetLatLon(ORIGIN, 0, 18)], { o: 1, c: 0 }),
    ]);
    const decision = evaluate(divided, targetAt(400, 18, { way: 2, dir: 1, hdg: 180, oneway: 1 }));
    expect(decision.relevant).toBe(false);
    expect(decision.reason).toBe('wrong_way_or_dir');
  });

  it('FR-RLY-06, FR-CTX-05 a stacked road on another layer stays silent', () => {
    const stacked = northboundScene([
      makeWay(1, [ORIGIN, offsetLatLon(ORIGIN, 2000, 0)], { o: 1, c: 0, l: 0 }),
      makeWay(2, [ORIGIN, offsetLatLon(ORIGIN, 2000, 0)], { o: 1, c: 0, l: 1 }),
    ]);
    const decision = evaluate(stacked, targetAt(400, 0, { way: 2, layer: 1 }));
    expect(decision.relevant).toBe(false);
    expect(decision.reason).toBe('layer_mismatch');
  });

  it('FR-RLY-06 a hazard more than 30 m off the path stays silent', () => {
    const decision = evaluate(scene, targetAt(400, 40, { way: null, dir: null }));
    expect(decision.relevant).toBe(false);
    expect(decision.reason).toMatch(/^lateral>/);
  });

  it('FR-RLY-08 a hazard behind the follower is never relevant', () => {
    const decision = evaluate(scene, targetAt(20, 0));
    expect(decision.relevant).toBe(false);
    expect(decision.reason).toBe('behind');
  });

  it('FR-RLY-08 queued traffic below 15 km/h stays silent', () => {
    const decision = evaluate(scene, targetAt(400, 0), kmhToMs(10));
    expect(decision.relevant).toBe(false);
    expect(decision.reason).toBe(`speed<${config.rel.minFollowerKmh}`);
  });

  it('FR-RLY-07 a hazard beyond the warning window stays silent', () => {
    const far = warningDistanceM(CRUISE_MS, 'CAR', 'RED') + 20;
    const decision = evaluate(scene, targetAt(100 + far, 0));
    expect(decision.relevant).toBe(false);
    expect(decision.reason).toMatch(/^out_of_window/);
  });

  it('FR-RLY-07 a hazard at the 80 km/h Red window is relevant', () => {
    const windowM = warningDistanceM(CRUISE_MS, 'CAR', 'RED');
    const decision = evaluate(scene, targetAt(100 + windowM - 1, 0));
    expect(decision.relevant).toBe(true);
  });

  it('FR-RLY-09 opposite heading on a two-way road stays silent', () => {
    const twoWay = northboundScene([
      makeWay(1, [ORIGIN, offsetLatLon(ORIGIN, 2000, 0)], { o: 0, c: 3 }),
    ]);
    const decision = evaluate(
      twoWay,
      targetAt(400, 0, { dir: 1, hdg: 180, oneway: 0, cls: 'secondary' }),
    );
    expect(decision.relevant).toBe(false);
    expect(decision.reason).toBe('heading_mismatch');
  });

  it('FR-RLY-09 same heading on a two-way road is relevant', () => {
    const twoWay = northboundScene([
      makeWay(1, [ORIGIN, offsetLatLon(ORIGIN, 2000, 0)], { o: 0, c: 3 }),
    ]);
    const decision = evaluate(
      twoWay,
      targetAt(400, 0, { dir: 1, hdg: 0, oneway: 0, cls: 'secondary' }),
    );
    expect(decision.relevant).toBe(true);
  });

  it('FR-CON-04 a team marker with no heading still alerts on a matching two-way road', () => {
    const twoWay = northboundScene([
      makeWay(1, [ORIGIN, offsetLatLon(ORIGIN, 2000, 0)], { o: 0, c: 3 }),
    ]);
    const decision = evaluate(
      twoWay,
      targetAt(400, 0, { dir: 1, hdg: null, oneway: 0, cls: 'secondary', lvl: 'RED_PLUS' }),
    );
    expect(decision.relevant).toBe(true);
  });

  it('FR-RLY-06 unknown road uses the 45 degree heading test', () => {
    const same = evaluate(scene, targetAt(400, 0, { way: null, dir: null, hdg: 20 }));
    const opposite = evaluate(scene, targetAt(400, 0, { way: null, dir: null, hdg: 180 }));
    expect(same.relevant).toBe(true);
    expect(opposite.relevant).toBe(false);
    expect(opposite.reason).toBe('heading_mismatch');
  });

  it('FR-RLY-10 a stopped car in a residential lane alerts nobody', () => {
    const lane = northboundScene([
      makeWay(1, [ORIGIN, offsetLatLon(ORIGIN, 2000, 0)], { o: 0, c: 6 }),
    ]);
    const stopped = evaluate(lane, targetAt(400, 0, { cls: 'residential', oneway: 0, lvl: 'RED' }));
    const crash = evaluate(
      lane,
      targetAt(400, 0, { cls: 'residential', oneway: 0, lvl: 'RED_PLUS' }),
    );
    expect(stopped.relevant).toBe(false);
    expect(stopped.reason).toBe('low_speed_road');
    expect(crash.relevant).toBe(true);
  });

  it('FR-RLY-10 a test area still alerts on a residential lane', () => {
    const lane = northboundScene([
      makeWay(1, [ORIGIN, offsetLatLon(ORIGIN, 2000, 0)], { o: 0, c: 6 }),
    ]);
    const decision = evaluate(
      lane,
      targetAt(400, 0, { cls: 'residential', oneway: 0, lvl: 'RED' }),
      CRUISE_MS,
      true,
    );
    expect(decision.relevant).toBe(true);
  });

  it('FR-SPD-04 Fog Mode does not change which hazards alert', () => {
    const decision = evaluate(scene, targetAt(400, 0));
    expect(decision.relevant).toBe(true);
  });
});

describe('place merge, priority, expiry', () => {
  const scene = northboundScene([
    makeWay(1, [ORIGIN, offsetLatLon(ORIGIN, 800, 0)], { o: 1, nx: [2] }),
    makeWay(2, [offsetLatLon(ORIGIN, 800, 0), offsetLatLon(ORIGIN, 1600, 0)], { o: 1, pv: [1] }),
  ]);

  it('FR-RLY-05 a cluster that lists the hazard id merges', () => {
    const hazard = offsetLatLon(ORIGIN, 500, 0);
    expect(
      shouldMergeIntoPlace({
        clusterHzs: ['01JFXA0000CRASH0000000000A'],
        hazardId: '01JFXA0000CRASH0000000000A',
        clusterPoints: [],
        hazard: { lat: hazard.lat, lon: hazard.lon, way: 1, dir: 1, layer: 0 },
        path: scene.path,
        index: scene.index,
      }),
    ).toBe(true);
  });

  it('FR-RLY-05 hazards within 150 m along the look-ahead path merge across a way split', () => {
    const tail = offsetLatLon(ORIGIN, 760, 0);
    const hazard = offsetLatLon(ORIGIN, 860, 0);
    expect(
      shouldMergeIntoPlace({
        clusterHzs: [],
        hazardId: '01JFXA0000CRASH0000000000B',
        clusterPoints: [{ lat: tail.lat, lon: tail.lon, way: 1, dir: 1, layer: 0 }],
        hazard: { lat: hazard.lat, lon: hazard.lon, way: 2, dir: 1, layer: 0 },
        path: scene.path,
        index: scene.index,
      }),
    ).toBe(true);
  });

  it('FR-RLY-05 hazards more than 150 m apart stay separate places', () => {
    const tail = offsetLatLon(ORIGIN, 400, 0);
    const hazard = offsetLatLon(ORIGIN, 700, 0);
    expect(
      shouldMergeIntoPlace({
        clusterHzs: [],
        hazardId: '01JFXA0000CRASH0000000000C',
        clusterPoints: [{ lat: tail.lat, lon: tail.lon, way: 1, dir: 1, layer: 0 }],
        hazard: { lat: hazard.lat, lon: hazard.lon, way: 1, dir: 1, layer: 0 },
        path: scene.path,
        index: scene.index,
      }),
    ).toBe(false);
  });

  it('FR-ALR-07, EC-22 highest level wins, then the nearest', () => {
    const best = pickAlertCandidate([
      { id: 'amber-near', lvl: 'AMBER' as const, alongM: 80 },
      { id: 'red-far', lvl: 'RED' as const, alongM: 400 },
      { id: 'red-near', lvl: 'RED' as const, alongM: 200 },
      { id: 'plus', lvl: 'RED_PLUS' as const, alongM: 500 },
    ]);
    expect(best?.id).toBe('plus');
    const reds = pickAlertCandidate([
      { id: 'red-far', lvl: 'RED' as const, alongM: 400 },
      { id: 'red-near', lvl: 'RED' as const, alongM: 200 },
    ]);
    expect(reds?.id).toBe('red-near');
  });

  it('FR-TRU-05, property 9 a place past its expires is never alerted', () => {
    expect(isPlaceExpired(501, 500)).toBe(true);
    expect(isPlaceExpired(500, 500)).toBe(false);
  });

  it('FR-RLY-08 a passed hazard is dismissed after 20 m behind', () => {
    expect(isDismissedBehind(-21)).toBe(true);
    expect(isDismissedBehind(-20)).toBe(false);
  });
});

describe('alert scheduler, fog, advice', () => {
  it('FR-ALR-03 first line plays at once; later lines only on a lower bucket, 5 s apart', () => {
    const first = stepAlertSchedule(null, 750, 0);
    expect(first.speak).toBe(true);
    expect(first.bucket).toBe(500);

    const same = stepAlertSchedule(first.next, 620, 2_000);
    expect(same.speak).toBe(false);

    const tooSoon = stepAlertSchedule(first.next, 480, 3_000);
    expect(tooSoon.speak).toBe(false);

    const next = stepAlertSchedule(first.next, 480, 5_000);
    expect(next.speak).toBe(true);
    expect(next.bucket).toBe(300);
  });

  it('FR-ALR-03, Q12 below 100 m the no-distance line plays once', () => {
    const first = stepAlertSchedule(null, 150, 0);
    expect(first.bucket).toBe(100);
    const close = stepAlertSchedule(first.next, 80, 5_000);
    expect(close.speak).toBe(true);
    expect(close.bucket).toBeNull();
    const again = stepAlertSchedule(close.next, 40, 12_000);
    expect(again.speak).toBe(false);
  });

  it('FR-QUE-03 a 100 m tail jump re-announces only when the bucket differs', () => {
    const first = stepAlertSchedule(null, 480, 0);
    expect(first.bucket).toBe(300);
    const jumpSameBucket = stepAlertSchedule(first.next, 360, 5_000);
    expect(jumpSameBucket.speak).toBe(false);
    const jumpNewBucket = stepAlertSchedule(first.next, 280, 5_000);
    expect(jumpNewBucket.speak).toBe(true);
    expect(jumpNewBucket.bucket).toBe(200);
  });

  it('FR-SPD-04 Fog Mode turns on at 1000 m and off only after 1500 m for 15 min', () => {
    let state = stepFogHysteresis({ fogMode: false, clearSinceMs: null }, 1000, 0);
    expect(state.fogMode).toBe(true);
    state = stepFogHysteresis(state, 1600, 1_000);
    expect(state.fogMode).toBe(true);
    state = stepFogHysteresis(state, 1600, 1_000 + 14 * 60_000);
    expect(state.fogMode).toBe(true);
    state = stepFogHysteresis(state, 1400, 1_000 + 14 * 60_000 + 1);
    expect(state.fogMode).toBe(true);
    expect(state.clearSinceMs).toBeNull();
    state = stepFogHysteresis(state, 1600, 20 * 60_000);
    state = stepFogHysteresis(state, 1600, 20 * 60_000 + 15 * 60_000);
    expect(state.fogMode).toBe(false);
  });

  it('FR-SPD-05 advice waits 10 s, repeats at most every 3 min, never during an alert', () => {
    const idle = { overSinceMs: null, lastAdviceAtMs: null };
    const start = stepSafeSpeedAdvice(idle, {
      fogMode: true,
      alertActive: false,
      beaconActive: false,
      speedKmh: 50,
      safeSpeedKmh: 30,
      nowMs: 0,
    });
    expect(start.speak).toBe(false);
    const held = stepSafeSpeedAdvice(start.next, {
      fogMode: true,
      alertActive: false,
      beaconActive: false,
      speedKmh: 50,
      safeSpeedKmh: 30,
      nowMs: 10_000,
    });
    expect(held.speak).toBe(true);
    const duringAlert = stepSafeSpeedAdvice(held.next, {
      fogMode: true,
      alertActive: true,
      beaconActive: false,
      speedKmh: 50,
      safeSpeedKmh: 30,
      nowMs: 20_000,
    });
    expect(duringAlert.speak).toBe(false);
    const tooSoon = stepSafeSpeedAdvice(held.next, {
      fogMode: true,
      alertActive: false,
      beaconActive: false,
      speedKmh: 50,
      safeSpeedKmh: 30,
      nowMs: 20_000,
    });
    expect(tooSoon.speak).toBe(false);
    const repeat = stepSafeSpeedAdvice(
      { overSinceMs: 0, lastAdviceAtMs: 10_000 },
      {
        fogMode: true,
        alertActive: false,
        beaconActive: false,
        speedKmh: 50,
        safeSpeedKmh: 30,
        nowMs: 190_000,
      },
    );
    expect(repeat.speak).toBe(true);
  });

  it('FR-SPD-05, Q15 advice is silent outside 10 to 80 km/h', () => {
    const held = stepSafeSpeedAdvice(
      { overSinceMs: 0, lastAdviceAtMs: null },
      {
        fogMode: true,
        alertActive: false,
        beaconActive: false,
        speedKmh: 40,
        safeSpeedKmh: 5,
        nowMs: 10_000,
      },
    );
    expect(held.speak).toBe(false);
  });
});
