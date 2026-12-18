import { config } from '@kohra/core/contracts';
import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  createSpeedEstimator,
  isStill,
  type EstimateSnapshot,
  type GpsFix,
  type MotionSample,
  type Vec3,
} from './index';

const GRAVITY = 9.81;
const DT_50HZ_MS = 1000 / config.motion.hz;
const BASE_LAT = 28.07121;
const BASE_LON = 77.03452;

function kmhToMs(kmh: number): number {
  return kmh / 3.6;
}

function msToKmh(ms: number): number {
  return ms * 3.6;
}

function moveNorthLat(lat0: number, northM: number): number {
  return lat0 + (northM / 6_371_000) * (180 / Math.PI);
}

function moveEastLon(lat0: number, lon0: number, eastM: number): number {
  const cosLat = Math.cos((lat0 * Math.PI) / 180);
  return lon0 + (eastM / (6_371_000 * cosLat)) * (180 / Math.PI);
}

function makeMotionSample(
  tMs: number,
  acc: Vec3 = { x: 0, y: 0, z: GRAVITY },
  gyro: Vec3 = { x: 0, y: 0, z: 0 },
): MotionSample {
  return {
    axMs2: acc.x,
    ayMs2: acc.y,
    azMs2: acc.z,
    gxDegS: gyro.x,
    gyDegS: gyro.y,
    gzDegS: gyro.z,
    tMs,
  };
}

function makeGpsFix(tMs: number, speedMs: number | null, overrides: Partial<GpsFix> = {}): GpsFix {
  return {
    lat: BASE_LAT,
    lon: BASE_LON,
    accM: 5,
    speedMs,
    headingDeg: 0,
    tMs,
    ...overrides,
  };
}

function cross(a: Vec3, b: Vec3): Vec3 {
  return {
    x: a.y * b.z - a.z * b.y,
    y: a.z * b.x - a.x * b.z,
    z: a.x * b.y - a.y * b.x,
  };
}

function normalize(v: Vec3): Vec3 {
  const n = Math.hypot(v.x, v.y, v.z);
  return { x: v.x / n, y: v.y / n, z: v.z / n };
}

function basisFromAngles(
  yawRad: number,
  pitchRad: number,
  rollRad: number,
  signFlip: 1 | -1,
): {
  readonly up: Vec3;
  readonly forward: Vec3;
} {
  const cy = Math.cos(yawRad);
  const sy = Math.sin(yawRad);
  const cp = Math.cos(pitchRad);
  const sp = Math.sin(pitchRad);
  const cr = Math.cos(rollRad);
  const sr = Math.sin(rollRad);

  const rawForward: Vec3 = {
    x: cy * cp,
    y: sy * cp,
    z: -sp,
  };
  const rawRight: Vec3 = {
    x: cy * sp * sr - sy * cr,
    y: sy * sp * sr + cy * cr,
    z: cp * sr,
  };
  const forward = normalize(rawForward);
  const up = normalize(cross(rawRight, forward));
  return {
    up: { x: up.x * signFlip, y: up.y * signFlip, z: up.z * signFlip },
    forward: { x: forward.x * signFlip, y: forward.y * signFlip, z: forward.z * signFlip },
  };
}

function runMountCheck(
  est: ReturnType<typeof createSpeedEstimator>,
  startMs: number,
  upVec: Vec3,
): number {
  est.startMountCheck(startMs);
  const count = Math.round(config.mount.checkS * config.motion.hz) + 1;
  let t = startMs;
  for (let i = 0; i < count; i += 1) {
    t = startMs + i * DT_50HZ_MS;
    est.pushMotion(
      makeMotionSample(t, {
        x: upVec.x * GRAVITY,
        y: upVec.y * GRAVITY,
        z: upVec.z * GRAVITY,
      }),
    );
  }
  return t;
}

function calibrateFullMount(
  upVec: Vec3 = { x: 0, y: 0, z: 1 },
  fwdVec: Vec3 = { x: 0, y: 1, z: 0 },
  biasMs2 = 0,
): { readonly est: ReturnType<typeof createSpeedEstimator>; readonly endMs: number } {
  const est = createSpeedEstimator();
  let t = runMountCheck(est, 0, upVec);

  const accels = [1.5, -1.2, 2.0, -1.8, 1.0, -1.5, 2.2, -2.0, 1.4, -1.0, 1.6, -1.3];
  let v = 5;
  t += 1000;
  est.pushGps(makeGpsFix(t, v));

  for (const g of accels) {
    const startT = t;
    const steps = config.motion.hz;
    for (let i = 1; i <= steps; i += 1) {
      const sampleT = startT + i * DT_50HZ_MS;
      const totalAlong = g + biasMs2;
      est.pushMotion(
        makeMotionSample(sampleT, {
          x: upVec.x * GRAVITY + fwdVec.x * totalAlong,
          y: upVec.y * GRAVITY + fwdVec.y * totalAlong,
          z: upVec.z * GRAVITY + fwdVec.z * totalAlong,
        }),
      );
    }
    t = startT + 1000;
    v = Math.max(1, v + g);
    est.pushGps(makeGpsFix(t, v));
  }

  return { est, endMs: t };
}

describe('isStill', () => {
  it('FR-DET-01 returns false for empty, single-sample, or sub-window buffers', () => {
    expect(isStill([])).toBe(false);
    expect(isStill([makeMotionSample(0)])).toBe(false);

    const shortSamples = Array.from({ length: 20 }, (_, i) => makeMotionSample(i * DT_50HZ_MS));
    expect(isStill(shortSamples)).toBe(false);
  });

  it('FR-DET-01 detects 1 s stillness regardless of gravity orientation and rejects vibration or rotation', () => {
    const still50Hz = Array.from({ length: config.motion.hz }, (_, i) =>
      makeMotionSample(
        i * DT_50HZ_MS,
        {
          x: 3.1,
          y: -4.2,
          z: Math.sqrt(GRAVITY * GRAVITY - 3.1 * 3.1 - 4.2 * 4.2) + (i % 2 === 0 ? 0.05 : -0.05),
        },
        { x: 0.5, y: -0.5, z: 0.5 },
      ),
    );
    expect(isStill(still50Hz)).toBe(true);

    const highAccStd = Array.from({ length: config.motion.hz }, (_, i) =>
      makeMotionSample(i * DT_50HZ_MS, { x: 0, y: 0, z: GRAVITY + (i % 2 === 0 ? 0.4 : -0.4) }),
    );
    expect(isStill(highAccStd)).toBe(false);

    const highGyro = Array.from({ length: config.motion.hz }, (_, i) =>
      makeMotionSample(i * DT_50HZ_MS, { x: 0, y: 0, z: GRAVITY }, { x: 0, y: 4.0, z: 0 }),
    );
    expect(isStill(highGyro)).toBe(false);
  });

  it('FR-DET-01 evaluates only the trailing still.windowS sliding window', () => {
    const noisyFirstSec = Array.from({ length: config.motion.hz }, (_, i) =>
      makeMotionSample(i * DT_50HZ_MS, { x: 0, y: 0, z: GRAVITY + (i % 2 === 0 ? 2.0 : -2.0) }),
    );
    const stillSecondSec = Array.from({ length: config.motion.hz }, (_, i) =>
      makeMotionSample((config.motion.hz + i) * DT_50HZ_MS),
    );
    expect(isStill([...noisyFirstSec, ...stillSecondSec])).toBe(true);
  });
});

describe('createSpeedEstimator', () => {
  it('FR-DET-01 keeps parked vEst below 3 km/h despite GPS drift up to 5 km/h', () => {
    const est = createSpeedEstimator();
    let t = runMountCheck(est, 0, { x: 0, y: 0, z: 1 });
    let maxVEstKmh = 0;

    for (let sec = 0; sec < 60; sec += 1) {
      for (let i = 1; i <= config.motion.hz; i += 1) {
        t += DT_50HZ_MS;
        const vib = i % 2 === 0 ? 0.08 : -0.08;
        const snap = est.pushMotion(
          makeMotionSample(t, { x: vib, y: -vib, z: GRAVITY + vib }, { x: 0.4, y: -0.3, z: 0.2 }),
        );
        maxVEstKmh = Math.max(maxVEstKmh, msToKmh(snap.vEstMs));
      }

      const driftKmh = 2.5 + 2.5 * Math.sin(sec * 0.7);
      const snap = est.pushGps(makeGpsFix(t, kmhToMs(driftKmh)));
      maxVEstKmh = Math.max(maxVEstKmh, msToKmh(snap.vEstMs));
      expect(snap.still).toBe(true);
      expect(snap.speedSource).toBe('zupt');
    }

    expect(maxVEstKmh).toBeLessThan(3);
  });

  it('FR-DET-01 keeps parked vEst below 3 km/h with derived GPS drift (speedMs null)', () => {
    const est = createSpeedEstimator();
    let t = 0;
    let maxVEstKmh = 0;

    for (let sec = 0; sec < 20; sec += 1) {
      for (let i = 1; i <= config.motion.hz; i += 1) {
        t += DT_50HZ_MS;
        const snap = est.pushMotion(makeMotionSample(t));
        maxVEstKmh = Math.max(maxVEstKmh, msToKmh(snap.vEstMs));
      }
      const jitterM = (sec % 2 === 0 ? 1 : -1) * 0.6;
      const snap = est.pushGps(
        makeGpsFix(t, null, {
          lat: moveNorthLat(BASE_LAT, jitterM),
          headingDeg: null,
        }),
      );
      maxVEstKmh = Math.max(maxVEstKmh, msToKmh(snap.vEstMs));
    }

    expect(maxVEstKmh).toBeLessThan(3);
  });

  it('FR-DET-01 TD 21 invariant 11 never reports motion while stillness holds and GPS speed < 2 m/s', () => {
    void fc.assert(
      fc.property(
        fc.double({ min: 0, max: 25, noNaN: true }),
        fc.array(fc.double({ min: 0, max: config.still.maxGpsSpeedMs - 0.01, noNaN: true }), {
          minLength: 1,
          maxLength: 8,
        }),
        fc.double({ min: -0.15, max: 0.15, noNaN: true }),
        (priorSpeedMs, gpsDrifts, vib) => {
          const est = createSpeedEstimator();
          let t = 0;
          est.pushGps(makeGpsFix(t, priorSpeedMs));

          for (let i = 1; i <= config.motion.hz + 5; i += 1) {
            t += DT_50HZ_MS;
            est.pushMotion(
              makeMotionSample(
                t,
                { x: 0, y: 0, z: GRAVITY + (i % 2 === 0 ? vib : -vib) },
                { x: 0.3, y: -0.3, z: 0.2 },
              ),
            );
          }

          for (const driftSpeed of gpsDrifts) {
            for (let i = 1; i <= config.motion.hz; i += 1) {
              t += DT_50HZ_MS;
              est.pushMotion(
                makeMotionSample(t, { x: 0, y: 0, z: GRAVITY + (i % 2 === 0 ? vib : -vib) }),
              );
            }
            const snap = est.pushGps(makeGpsFix(t, driftSpeed));
            expect(snap.still).toBe(true);
            expect(snap.speedSource).toBe('zupt');
            expect(snap.vEstMs).toBeLessThan(kmhToMs(config.stop.stillKmh));
          }
        },
      ),
      { numRuns: 40 },
    );
  });

  it('FR-DET-01 rejects a 1-fix 30 km/h GPS jump while moving and while parked', () => {
    const { est, endMs } = calibrateFullMount();
    let t = endMs;
    const cruiseMs = kmhToMs(50);

    for (let sec = 0; sec < 5; sec += 1) {
      for (let i = 1; i <= config.motion.hz; i += 1) {
        t += DT_50HZ_MS;
        est.pushMotion(makeMotionSample(t));
      }
      est.pushGps(makeGpsFix(t, cruiseMs));
    }

    for (let i = 1; i <= config.motion.hz; i += 1) {
      t += DT_50HZ_MS;
      est.pushMotion(makeMotionSample(t));
    }
    const jumped = est.pushGps(makeGpsFix(t, kmhToMs(80)));
    expect(jumped.lastGpsRejected).toBe(true);
    expect(Math.abs(msToKmh(jumped.vEstMs) - 50)).toBeLessThan(2);

    t += 1000;
    const recovered = est.pushGps(makeGpsFix(t, cruiseMs));
    expect(recovered.lastGpsRejected).toBe(false);

    const parked = createSpeedEstimator();
    let pt = 0;
    for (let i = 0; i < config.motion.hz + 10; i += 1) {
      pt += DT_50HZ_MS;
      parked.pushMotion(makeMotionSample(pt));
    }
    parked.pushGps(makeGpsFix(pt, 0.2));
    for (let i = 0; i < config.motion.hz; i += 1) {
      pt += DT_50HZ_MS;
      parked.pushMotion(makeMotionSample(pt));
    }
    const parkedJump = parked.pushGps(makeGpsFix(pt, kmhToMs(30)));
    expect(parkedJump.lastGpsRejected).toBe(true);
    expect(msToKmh(parkedJump.vEstMs)).toBeLessThan(1);
  });

  it('FR-DET-01 rejects a 1-fix 30 km/h derived-speed GPS jump and recovers cleanly on the next fix', () => {
    const est = createSpeedEstimator();
    est.setMotionUnavailable();
    let northM = 0;
    const cruiseMs = kmhToMs(50);

    for (let sec = 1; sec <= 5; sec += 1) {
      northM += cruiseMs;
      est.pushGps(
        makeGpsFix(sec * 1000, null, {
          lat: moveNorthLat(BASE_LAT, northM),
          headingDeg: null,
        }),
      );
    }

    const jumped = est.pushGps(
      makeGpsFix(6000, null, {
        lat: moveNorthLat(BASE_LAT, northM + cruiseMs + kmhToMs(30)),
        headingDeg: null,
      }),
    );
    expect(jumped.lastGpsRejected).toBe(true);
    expect(Math.abs(msToKmh(jumped.vEstMs) - 50)).toBeLessThan(3);

    northM += 2 * cruiseMs;
    const recovered = est.pushGps(
      makeGpsFix(7000, null, {
        lat: moveNorthLat(BASE_LAT, northM),
        headingDeg: null,
      }),
    );
    expect(recovered.lastGpsRejected).toBe(false);
    expect(Math.abs(msToKmh(recovered.vEstMs) - 50)).toBeLessThan(3);
  });

  it('FR-DET-01 derives GPS speed and heading when null and holds heading while stationary', () => {
    const est = createSpeedEstimator();
    est.setMotionUnavailable();

    est.pushGps(makeGpsFix(0, null, { lat: BASE_LAT, lon: BASE_LON, headingDeg: null }));
    const eastMove = est.pushGps(
      makeGpsFix(1000, null, {
        lat: BASE_LAT,
        lon: moveEastLon(BASE_LAT, BASE_LON, 15),
        headingDeg: null,
      }),
    );
    expect(eastMove.vEstMs).toBeCloseTo(15, 0);
    expect(eastMove.headingDeg).not.toBeNull();
    expect(Math.abs((eastMove.headingDeg ?? 0) - 90)).toBeLessThan(1);

    const stationary = est.pushGps(
      makeGpsFix(2000, 0, {
        lat: BASE_LAT,
        lon: moveEastLon(BASE_LAT, BASE_LON, 15.1),
        headingDeg: null,
      }),
    );
    expect(Math.abs((stationary.headingDeg ?? 0) - 90)).toBeLessThan(1);
  });

  it('FR-DET-01 resamples 60 Hz motion inputs into the 50 Hz estimator buffer cleanly', () => {
    const est = createSpeedEstimator();
    est.startMountCheck(0);
    const dt60Ms = 1000 / 60;
    let lastSnap: EstimateSnapshot = est.snapshot();
    for (let i = 0; i <= 310; i += 1) {
      lastSnap = est.pushMotion(makeMotionSample(i * dt60Ms));
    }
    expect(lastSnap.still).toBe(true);
    expect(lastSnap.mountState.kind).toBe('down_only');
  });

  it('FR-ONB-05 completes mount check in <= 10 s, fails if shaken, and calibrates ux after minSamples', () => {
    const shaken = createSpeedEstimator();
    shaken.startMountCheck(0);
    let snap = shaken.snapshot();
    for (let i = 0; i <= 10 * config.motion.hz; i += 1) {
      snap = shaken.pushMotion(
        makeMotionSample(
          i * DT_50HZ_MS,
          { x: i % 2 === 0 ? 3 : -3, y: 0, z: GRAVITY },
          { x: 10, y: 0, z: 0 },
        ),
      );
    }
    expect(snap.mountState.kind).toBe('unmounted');

    const { est } = calibrateFullMount();
    const cal = est.snapshot();
    expect(cal.mountCalibrated).toBe(true);
    expect(cal.mountState.kind).toBe('calibrated');
    expect(cal.speedSource).toBe('kalman_mounted');
  });

  it('FR-ONB-05 ignores low-accel samples below cal.minAbsAccel and rejects uncorrelated motion', () => {
    const est = createSpeedEstimator();
    let t = runMountCheck(est, 0, { x: 0, y: 0, z: 1 });
    let v = 10;
    t += 1000;
    est.pushGps(makeGpsFix(t, v));

    for (let s = 0; s < 15; s += 1) {
      const startT = t;
      for (let i = 1; i <= config.motion.hz; i += 1) {
        t = startT + i * DT_50HZ_MS;
        est.pushMotion(makeMotionSample(t, { x: 0, y: 0.3, z: GRAVITY }));
      }
      v += 0.3;
      est.pushGps(makeGpsFix(t, v));
    }
    expect(est.snapshot().mountState.kind).toBe('down_only');
    if (est.snapshot().mountState.kind === 'down_only') {
      expect(est.snapshot().mountState).toMatchObject({ sampleCount: 0 });
    }

    for (let s = 0; s < 12; s += 1) {
      const startT = t;
      const g = s % 2 === 0 ? 2.0 : -2.0;
      for (let i = 1; i <= config.motion.hz; i += 1) {
        t = startT + i * DT_50HZ_MS;
        const angle = (s * 1.9) % (2 * Math.PI);
        est.pushMotion(
          makeMotionSample(t, {
            x: 2.0 * Math.cos(angle),
            y: 2.0 * Math.sin(angle),
            z: GRAVITY,
          }),
        );
      }
      v += g;
      est.pushGps(makeGpsFix(t, v));
    }
    expect(est.snapshot().mountCalibrated).toBe(false);
  });

  it('FR-ONB-05 property invariance across arbitrary 3D phone orientations and axis sign flips', () => {
    void fc.assert(
      fc.property(
        fc.double({ min: -Math.PI, max: Math.PI, noNaN: true }),
        fc.double({ min: -Math.PI / 2 + 0.05, max: Math.PI / 2 - 0.05, noNaN: true }),
        fc.double({ min: -Math.PI, max: Math.PI, noNaN: true }),
        fc.constantFrom<1 | -1>(1, -1),
        (yaw, pitch, roll, signFlip) => {
          const { up, forward } = basisFromAngles(yaw, pitch, roll, signFlip);
          const { est, endMs } = calibrateFullMount(up, forward, 0.25);

          const snap = est.snapshot();
          expect(snap.mountCalibrated).toBe(true);
          expect(snap.speedSource).toBe('kalman_mounted');

          let t = endMs;
          const brakeDecel = -4.0;
          for (let i = 1; i <= 25; i += 1) {
            t += DT_50HZ_MS;
            const totalAlong = brakeDecel + 0.25;
            est.pushMotion(
              makeMotionSample(t, {
                x: up.x * GRAVITY + forward.x * totalAlong,
                y: up.y * GRAVITY + forward.y * totalAlong,
                z: up.z * GRAVITY + forward.z * totalAlong,
              }),
            );
          }
          const brakingSnap = est.snapshot();
          expect(brakingSnap.aEstMs2).toBeLessThan(-3.5);
        },
      ),
      { numRuns: 25 },
    );
  });

  it('FR-ONB-05 refreshes uz on cal.stillRefreshS for small tilt and resets on > 20 deg for 2 s', () => {
    const { est, endMs } = calibrateFullMount();
    let t = endMs;

    const smallAngleRad = (5 * Math.PI) / 180;
    const smallTilt: Vec3 = {
      x: GRAVITY * Math.sin(smallAngleRad),
      y: 0,
      z: GRAVITY * Math.cos(smallAngleRad),
    };
    for (let i = 1; i <= config.motion.hz; i += 1) {
      t += DT_50HZ_MS;
      est.pushMotion(makeMotionSample(t, smallTilt));
    }
    est.pushGps(makeGpsFix(t, 0));

    const refreshSteps = Math.round(config.cal.stillRefreshS * config.motion.hz) + 2;
    for (let i = 1; i <= refreshSteps; i += 1) {
      t += DT_50HZ_MS;
      est.pushMotion(makeMotionSample(t, smallTilt));
    }
    const afterRefresh = est.snapshot();
    expect(afterRefresh.mountState.kind).toBe('calibrated');
    if (afterRefresh.mountState.kind === 'calibrated') {
      expect(afterRefresh.mountState.uz.x).toBeGreaterThan(0.05);
    }

    const largeAngleRad = (30 * Math.PI) / 180;
    const largeTilt: Vec3 = {
      x: GRAVITY * Math.sin(largeAngleRad),
      y: 0,
      z: GRAVITY * Math.cos(largeAngleRad),
    };
    for (let i = 1; i <= config.motion.hz; i += 1) {
      t += DT_50HZ_MS;
      est.pushMotion(makeMotionSample(t, largeTilt));
    }
    expect(est.snapshot().mountCalibrated).toBe(true);

    for (let i = 1; i <= config.motion.hz; i += 1) {
      t += DT_50HZ_MS;
      est.pushMotion(makeMotionSample(t, smallTilt));
    }
    expect(est.snapshot().mountCalibrated).toBe(true);

    const resetSteps = Math.round(config.cal.resetHoldS * config.motion.hz) + 2;
    for (let i = 1; i <= resetSteps; i += 1) {
      t += DT_50HZ_MS;
      est.pushMotion(makeMotionSample(t, largeTilt));
    }
    const afterReset = est.snapshot();
    expect(afterReset.mountCalibrated).toBe(false);
    expect(afterReset.mountState.kind).toBe('unmounted');
    expect(afterReset.speedSource).toBe('zupt');

    let movingAfterReset = afterReset;
    for (let i = 1; i <= 20; i += 1) {
      t += DT_50HZ_MS;
      movingAfterReset = est.pushMotion(makeMotionSample(t, largeTilt, { x: 10, y: 0, z: 0 }));
    }
    expect(movingAfterReset.still).toBe(false);
    expect(movingAfterReset.speedSource).toBe('kalman_unmounted');
  });

  it('FR-ONB-05 supports skipMountCheck and setMotionUnavailable fallbacks plus reset', () => {
    const est = createSpeedEstimator();
    est.startMountCheck(0);
    expect(est.skipMountCheck()).toEqual({ kind: 'unmounted' });

    est.setMotionUnavailable();
    let snap = est.pushMotion(makeMotionSample(20));
    expect(snap.hasMotion).toBe(false);
    expect(snap.still).toBe(false);
    expect(snap.speedSource).toBe('kalman_gps_only');

    est.pushGps(makeGpsFix(1000, 15));
    snap = est.pushGps(makeGpsFix(2000, 10));
    expect(snap.speedSource).toBe('kalman_gps_only');
    expect(snap.vEstMs).toBeCloseTo(10, 0);
    expect(snap.aEstMs2).toBeLessThan(-2);

    est.reset();
    const fresh = est.snapshot();
    expect(fresh.hasMotion).toBe(true);
    expect(fresh.vEstMs).toBe(0);
    expect(fresh.mountState.kind).toBe('unmounted');
  });

  it('EC-01 handles stop-and-go red-light queue with ZUPT and smooth pull-away', () => {
    const { est, endMs } = calibrateFullMount();
    let t = endMs;

    for (let sec = 0; sec < 5; sec += 1) {
      for (let i = 1; i <= config.motion.hz; i += 1) {
        t += DT_50HZ_MS;
        est.pushMotion(makeMotionSample(t));
      }
      const snap = est.pushGps(makeGpsFix(t, kmhToMs(3.5)));
      expect(snap.still).toBe(true);
      expect(msToKmh(snap.vEstMs)).toBeLessThan(3);
    }

    for (let sec = 0; sec < 4; sec += 1) {
      for (let i = 1; i <= config.motion.hz; i += 1) {
        t += DT_50HZ_MS;
        est.pushMotion(makeMotionSample(t, { x: 0, y: 2.5, z: GRAVITY }, { x: 1, y: 4, z: 0 }));
      }
      const snap = est.pushGps(makeGpsFix(t, (sec + 1) * 2.5));
      expect(snap.still).toBe(false);
      expect(snap.speedSource).toBe('kalman_mounted');
    }
    expect(est.snapshot().vEstMs).toBeGreaterThan(8);
  });

  it('EC-02 estimates hard deceleration accurately when braking to an unmapped signal stop', () => {
    const { est, endMs } = calibrateFullMount();
    let t = endMs;
    let v = est.snapshot().vEstMs;

    for (let sec = 0; sec < 6; sec += 1) {
      const accel = 2.4;
      for (let i = 1; i <= config.motion.hz; i += 1) {
        t += DT_50HZ_MS;
        v += accel / config.motion.hz;
        est.pushMotion(makeMotionSample(t, { x: 0, y: accel, z: GRAVITY }));
      }
      est.pushGps(makeGpsFix(t, v));
    }

    for (let sec = 0; sec < 3; sec += 1) {
      const decel = -4.2;
      for (let i = 1; i <= config.motion.hz; i += 1) {
        t += DT_50HZ_MS;
        v = Math.max(0, v + decel / config.motion.hz);
        est.pushMotion(makeMotionSample(t, { x: 0, y: decel, z: GRAVITY }));
      }
      const snap = est.pushGps(makeGpsFix(t, v));
      expect(snap.aEstMs2).toBeLessThan(-3.5);
      expect(snap.mountCalibrated).toBe(true);
    }
  });

  it('EC-03 keeps creeping toll queue unpinned while moving and pins once stopped', () => {
    const { est, endMs } = calibrateFullMount();
    let t = endMs;

    for (let sec = 0; sec < 3; sec += 1) {
      for (let i = 1; i <= config.motion.hz; i += 1) {
        t += DT_50HZ_MS;
        est.pushMotion(
          makeMotionSample(
            t,
            { x: 0, y: i % 2 === 0 ? 0.5 : -0.5, z: GRAVITY },
            { x: 0, y: 0, z: 4 },
          ),
        );
      }
      const creep = est.pushGps(makeGpsFix(t, 1.5));
      expect(creep.still).toBe(false);
      expect(creep.speedSource).toBe('kalman_mounted');
    }

    for (let sec = 0; sec < 3; sec += 1) {
      for (let i = 1; i <= config.motion.hz; i += 1) {
        t += DT_50HZ_MS;
        est.pushMotion(makeMotionSample(t));
      }
      const stopped = est.pushGps(makeGpsFix(t, 0.8));
      expect(stopped.still).toBe(true);
      expect(stopped.speedSource).toBe('zupt');
      expect(msToKmh(stopped.vEstMs)).toBeLessThan(3);
    }
  });

  it('NFR-14 produces deterministic bit-identical outputs for identical input streams', () => {
    const runSequence = (): readonly EstimateSnapshot[] => {
      const est = createSpeedEstimator();
      const out: EstimateSnapshot[] = [];
      let t = runMountCheck(est, 0, { x: 0, y: 0, z: 1 });
      out.push(est.snapshot());
      for (let sec = 1; sec <= 5; sec += 1) {
        for (let i = 1; i <= config.motion.hz; i += 1) {
          t += DT_50HZ_MS;
          out.push(est.pushMotion(makeMotionSample(t, { x: 0, y: 1.1, z: GRAVITY })));
        }
        out.push(est.pushGps(makeGpsFix(t, sec * 1.1)));
      }
      return out;
    };

    expect(runSequence()).toEqual(runSequence());
  });
});
