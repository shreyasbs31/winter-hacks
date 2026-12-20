import { config } from '@kohra/core/contracts';
import type { GpsFix, MotionSample } from '@kohra/core/estimate';
import { offsetLatLon } from './geo';
import type { Rng } from './rng';

const GRAVITY = 9.81;

export function motionSample(tMs: number, accelMs2: number, still: boolean): MotionSample {
  const noise = still ? 0 : 0.02;
  return {
    axMs2: 0,
    ayMs2: accelMs2 + noise,
    azMs2: GRAVITY,
    gxDegS: 0,
    gyDegS: 0,
    gzDegS: 0,
    tMs,
  };
}

export function gpsFix(opts: {
  readonly lat: number;
  readonly lon: number;
  readonly speedMs: number;
  readonly headingDeg: number;
  readonly tMs: number;
  readonly rng: Rng;
}): GpsFix {
  const north = opts.rng.normal() * config.sim.gpsNoiseM;
  const east = opts.rng.normal() * config.sim.gpsNoiseM;
  const noisy = offsetLatLon({ lat: opts.lat, lon: opts.lon }, north, east);
  return {
    lat: noisy.lat,
    lon: noisy.lon,
    accM: config.sim.gpsNoiseM,
    speedMs: Math.max(0, opts.speedMs),
    headingDeg: opts.headingDeg,
    tMs: opts.tMs,
  };
}

/**
 * Pre-calibrate a mounted phone before the scenario clock, matching the estimator tests:
 * still for mount.checkS, then GPS-correlated accel/brake on the Y axis.
 */
export function calibrationPlan(): {
  readonly stillS: number;
  readonly accelPattern: readonly number[];
} {
  return {
    stillS: config.mount.checkS,
    accelPattern: [1.5, -1.2, 2.0, -1.8, 1.0, -1.5, 2.2, -2.0, 1.4, -1.0, 1.6, -1.3],
  };
}

export { GRAVITY };
