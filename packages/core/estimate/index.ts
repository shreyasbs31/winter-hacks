import type { KohraConfig } from '@kohra/core/contracts';

/** GPS sample in internal units (metres, seconds, m/s) fed to the estimator. */
export interface GpsFix {
  readonly lat: number;
  readonly lon: number;
  readonly accM: number;
  readonly speedMs: number | null;
  /** Degrees clockwise from north [0..360], or null when stationary/unavailable. */
  readonly headingDeg: number | null;
  /** Server-corrected epoch milliseconds. */
  readonly tMs: number;
}

/** Resampled inertial sample (`motion.hz` = 50 Hz): accel with gravity (m/s^2), gyro (deg/s). */
export interface MotionSample {
  readonly axMs2: number;
  readonly ayMs2: number;
  readonly azMs2: number;
  readonly gxDegS: number;
  readonly gyDegS: number;
  readonly gzDegS: number;
  readonly tMs: number;
}

export interface Vec3 {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

/** Phone mount calibration state learned from gravity (down `uz`) and GPS braking/accel (`ux`). */
export type MountCalibrationState =
  | { readonly kind: 'unmounted' }
  | { readonly kind: 'checking'; readonly startedAtMs: number; readonly sampleCount: number }
  | {
      readonly kind: 'down_only';
      readonly uz: Vec3;
      readonly sampleCount: number;
      readonly r2: number;
    }
  | { readonly kind: 'calibrated'; readonly uz: Vec3; readonly ux: Vec3; readonly r2: number };

export type SpeedSource = 'kalman_mounted' | 'kalman_unmounted' | 'kalman_gps_only' | 'zupt';

/** Filtered kinematic state consumed by `@kohra/core/detect` and `@kohra/core/match`. */
export interface EstimateSnapshot {
  readonly vEstMs: number;
  readonly aEstMs2: number;
  readonly still: boolean;
  readonly mountCalibrated: boolean;
  readonly mountState: MountCalibrationState;
  readonly hasMotion: boolean;
  readonly headingDeg: number | null;
  readonly speedSource: SpeedSource;
  readonly lastGpsRejected: boolean;
  readonly tMs: number;
}

/** Stateful sensor estimator owning the stillness window, mount calibration, and Kalman speed filter. */
export interface SpeedEstimator {
  startMountCheck(nowMs: number): MountCalibrationState;
  skipMountCheck(): MountCalibrationState;
  setMotionUnavailable(): void;
  pushMotion(sample: MotionSample): EstimateSnapshot;
  pushGps(fix: GpsFix): EstimateSnapshot;
  snapshot(): EstimateSnapshot;
  reset(): void;
}

/** Evaluates the 1 s magnitude-based stillness test (`still.*`). Feeds ZUPT only, never declares stops. */
export function isStill(samples: readonly MotionSample[], cfg?: KohraConfig): boolean {
  void samples;
  void cfg;
  throw new Error('Not implemented: M-02 isStill');
}

/** Creates a deterministic speed/acceleration estimator (Kalman filter + mount calibration + ZUPT). */
export function createSpeedEstimator(cfg?: KohraConfig): SpeedEstimator {
  void cfg;
  throw new Error('Not implemented: M-02 createSpeedEstimator');
}
