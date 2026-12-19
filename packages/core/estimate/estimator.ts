import { config, type KohraConfig } from '@kohra/core/contracts';
import { MountCalibrator } from './calibration';
import { bearingDeg, haversineDistanceM, normalizeHeadingDeg } from './geodesy';
import type {
  EstimateSnapshot,
  GpsFix,
  MotionSample,
  MountCalibrationState,
  SpeedEstimator,
  SpeedSource,
} from './index';
import { SpeedKalmanFilter } from './kalman';
import { MotionBuffer } from './motion-buffer';
import { evaluateStillness } from './stillness';
import { vecDot, vecReject } from './vec3';

const BUFFER_SECONDS = 10;
const MIN_HEADING_DISPLACEMENT_M = 1.0;
const MIN_CAL_INTERVAL_S = 0.8;
const MAX_CAL_INTERVAL_S = 5.0;

interface GpsObservation {
  readonly speedMs: number;
  readonly sigmaMs: number;
  readonly headingDeg: number | null;
}

class DeterministicSpeedEstimator implements SpeedEstimator {
  private readonly cfg: KohraConfig;
  private readonly buffer: MotionBuffer;
  private readonly calibrator: MountCalibrator;
  private readonly kf: SpeedKalmanFilter;

  private hasMotion = true;
  private still = false;
  private headingDeg: number | null = null;
  private lastGpsRejected = false;
  private lastTMs = 0;
  private filterTMs: number | null = null;

  private prevGpsFix: GpsFix | null = null;
  private lastAcceptedGpsSpeedMs: number | null = null;
  private calAnchorFix: { readonly tMs: number; readonly speedMs: number } | null = null;

  constructor(cfg: KohraConfig) {
    this.cfg = cfg;
    this.buffer = new MotionBuffer(cfg.motion.hz, BUFFER_SECONDS);
    this.calibrator = new MountCalibrator();
    this.kf = new SpeedKalmanFilter(cfg);
  }

  startMountCheck(nowMs: number): MountCalibrationState {
    return this.calibrator.startMountCheck(nowMs);
  }

  skipMountCheck(): MountCalibrationState {
    return this.calibrator.skipMountCheck();
  }

  setMotionUnavailable(): void {
    this.hasMotion = false;
    this.still = false;
    this.calibrator.skipMountCheck();
    this.kf.setMode('unmounted', this.cfg);
  }

  pushMotion(sample: MotionSample): EstimateSnapshot {
    if (!this.hasMotion) {
      return this.snapshot();
    }
    const gridSamples = this.buffer.pushRaw(sample);
    if (sample.tMs > this.lastTMs) {
      this.lastTMs = sample.tMs;
    }

    for (const gridSample of gridSamples) {
      this.stepGridMotion(gridSample);
    }
    return this.snapshot();
  }

  pushGps(fix: GpsFix): EstimateSnapshot {
    if (
      !Number.isFinite(fix.lat) ||
      !Number.isFinite(fix.lon) ||
      !Number.isFinite(fix.tMs) ||
      !Number.isFinite(fix.accM)
    ) {
      return this.snapshot();
    }
    if (this.prevGpsFix !== null && fix.tMs <= this.prevGpsFix.tMs) {
      return this.snapshot();
    }

    if (fix.tMs > this.lastTMs) {
      this.lastTMs = fix.tMs;
    }

    this.advanceFilterTo(fix.tMs);

    const obs = this.deriveObservation(fix);
    if (obs === null) {
      if (fix.headingDeg !== null && Number.isFinite(fix.headingDeg)) {
        this.headingDeg = normalizeHeadingDeg(fix.headingDeg);
      }
      this.prevGpsFix = fix;
      this.lastGpsRejected = false;
      return this.snapshot();
    }

    const accepted = this.kf.updateGps(obs.speedMs, obs.sigmaMs, this.cfg.kf.gateNis);
    if (accepted) {
      if (this.prevGpsFix !== null && this.lastAcceptedGpsSpeedMs !== null) {
        const dtS = (fix.tMs - this.prevGpsFix.tMs) / 1000;
        if (dtS > 0 && dtS <= MAX_CAL_INTERVAL_S) {
          this.calibrator.recordGpsAccelSample(
            fix.tMs,
            (obs.speedMs - this.lastAcceptedGpsSpeedMs) / dtS,
          );
        }
      }
      this.lastGpsRejected = false;
      this.lastAcceptedGpsSpeedMs = obs.speedMs;
      this.prevGpsFix = fix;
      if (obs.headingDeg !== null) {
        this.headingDeg = obs.headingDeg;
      }
      this.updateCalibrationFromGps(fix.tMs, obs.speedMs);
    } else if (this.hasMotion && this.still && obs.speedMs < this.cfg.still.maxGpsSpeedMs) {
      this.lastGpsRejected = false;
      this.lastAcceptedGpsSpeedMs = obs.speedMs;
      this.prevGpsFix = fix;
      this.kf.forceZeroPin(this.cfg.kf.zuptSigma);
    } else {
      this.lastGpsRejected = true;
    }

    if (this.isZuptActive()) {
      this.kf.updateZupt(this.cfg.kf.zuptSigma);
      if (this.kf.speedMs() >= this.cfg.still.maxGpsSpeedMs) {
        this.kf.forceZeroPin(this.cfg.kf.zuptSigma);
      }
    }

    return this.snapshot();
  }

  snapshot(): EstimateSnapshot {
    const mountState = this.calibrator.current();
    const mountCalibrated = mountState.kind === 'calibrated';
    const zuptActive = this.isZuptActive();

    let speedSource: SpeedSource;
    if (!this.hasMotion) {
      speedSource = 'kalman_gps_only';
    } else if (zuptActive) {
      speedSource = 'zupt';
    } else if (mountCalibrated) {
      speedSource = 'kalman_mounted';
    } else {
      speedSource = 'kalman_unmounted';
    }

    return {
      vEstMs: this.kf.speedMs(),
      aEstMs2: this.kf.accelMs2(),
      still: this.still,
      mountCalibrated,
      mountState,
      hasMotion: this.hasMotion,
      headingDeg: this.headingDeg,
      speedSource,
      lastGpsRejected: this.lastGpsRejected,
      tMs: this.lastTMs,
    };
  }

  reset(): void {
    this.hasMotion = true;
    this.still = false;
    this.headingDeg = null;
    this.lastGpsRejected = false;
    this.lastTMs = 0;
    this.filterTMs = null;
    this.prevGpsFix = null;
    this.lastAcceptedGpsSpeedMs = null;
    this.calAnchorFix = null;
    this.buffer.reset();
    this.calibrator.reset();
    this.kf.reset(this.cfg);
  }

  private stepGridMotion(sample: MotionSample): void {
    this.still = evaluateStillness(this.buffer.recent(this.cfg.still.windowS), this.cfg);
    const allowStillRefresh = (this.lastAcceptedGpsSpeedMs ?? 0) < this.cfg.still.maxGpsSpeedMs;
    const transition = this.calibrator.onMotionSample(
      sample,
      this.still,
      allowStillRefresh,
      this.buffer,
      this.cfg,
    );
    if (transition === 'reset') {
      this.kf.setMode('unmounted', this.cfg);
      this.calAnchorFix = null;
    }

    const dtS = this.filterTMs === null ? 0 : Math.max(0, (sample.tMs - this.filterTMs) / 1000);
    this.filterTMs = sample.tMs;

    const mountState = this.calibrator.current();
    if (mountState.kind === 'calibrated') {
      this.kf.setMode('mounted', this.cfg);
      const acc = { x: sample.axMs2, y: sample.ayMs2, z: sample.azMs2 };
      const ah = vecReject(acc, mountState.uz);
      const along = vecDot(ah, mountState.ux);
      this.kf.predictMounted(along, dtS, this.cfg);
    } else {
      this.kf.setMode('unmounted', this.cfg);
      this.kf.predictUnmounted(dtS, this.cfg);
    }

    if (this.isZuptActive()) {
      this.kf.updateZupt(this.cfg.kf.zuptSigma);
    }
  }

  private advanceFilterTo(tMs: number): void {
    if (this.filterTMs === null) {
      this.filterTMs = tMs;
      return;
    }
    if (tMs <= this.filterTMs) {
      return;
    }
    const dtS = (tMs - this.filterTMs) / 1000;
    this.filterTMs = tMs;
    const mountState = this.calibrator.current();
    if (this.hasMotion && mountState.kind === 'calibrated') {
      this.kf.setMode('mounted', this.cfg);
      const along = dtS <= 0.1 ? this.kf.lastAlong() : 0;
      this.kf.predictMounted(along, dtS, this.cfg);
    } else {
      this.kf.setMode('unmounted', this.cfg);
      this.kf.predictUnmounted(dtS, this.cfg);
    }
  }

  private deriveObservation(fix: GpsFix): GpsObservation | null {
    const prev = this.prevGpsFix;
    const hasReportedSpeed =
      fix.speedMs !== null && Number.isFinite(fix.speedMs) && fix.speedMs >= 0;

    let distM = 0;
    let dtS = 0;
    if (prev !== null) {
      dtS = (fix.tMs - prev.tMs) / 1000;
      distM = haversineDistanceM(prev.lat, prev.lon, fix.lat, fix.lon);
    }

    let headingDeg: number | null = null;
    if (fix.headingDeg !== null && Number.isFinite(fix.headingDeg)) {
      headingDeg = normalizeHeadingDeg(fix.headingDeg);
    } else if (prev !== null && distM >= MIN_HEADING_DISPLACEMENT_M) {
      headingDeg = bearingDeg(prev.lat, prev.lon, fix.lat, fix.lon);
    }

    if (hasReportedSpeed && fix.speedMs !== null) {
      return {
        speedMs: fix.speedMs,
        sigmaMs: this.cfg.kf.gpsSpeedSigma,
        headingDeg,
      };
    }

    if (prev !== null && dtS > 0) {
      return {
        speedMs: distM / dtS,
        sigmaMs: this.cfg.kf.derivedSpeedSigma,
        headingDeg,
      };
    }

    return null;
  }

  private updateCalibrationFromGps(tMs: number, speedMs: number): void {
    const mountState = this.calibrator.current();
    if (!this.hasMotion || mountState.kind !== 'down_only') {
      this.calAnchorFix = null;
      return;
    }

    if (this.calAnchorFix === null) {
      this.calAnchorFix = { tMs, speedMs };
      return;
    }

    const dtS = (tMs - this.calAnchorFix.tMs) / 1000;
    if (dtS < MIN_CAL_INTERVAL_S) {
      return;
    }
    if (dtS <= MAX_CAL_INTERVAL_S) {
      const gAccel = (speedMs - this.calAnchorFix.speedMs) / dtS;
      const transition = this.calibrator.recordGpsInterval(
        this.calAnchorFix.tMs,
        tMs,
        gAccel,
        this.buffer,
        this.cfg,
      );
      if (transition === 'calibrated') {
        this.kf.setMode('mounted', this.cfg);
        this.calAnchorFix = null;
        return;
      }
    }
    this.calAnchorFix = { tMs, speedMs };
  }

  private isZuptActive(): boolean {
    if (!this.hasMotion || !this.still) {
      return false;
    }
    return (this.lastAcceptedGpsSpeedMs ?? 0) < this.cfg.still.maxGpsSpeedMs;
  }
}

export function isStillImpl(samples: readonly MotionSample[], cfg: KohraConfig = config): boolean {
  return evaluateStillness(samples, cfg);
}

export function createSpeedEstimatorImpl(cfg: KohraConfig = config): SpeedEstimator {
  return new DeterministicSpeedEstimator(cfg);
}
