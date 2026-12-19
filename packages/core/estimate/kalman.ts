import type { KohraConfig } from '@kohra/core/contracts';

type FilterMode = 'mounted' | 'unmounted';

const BIAS_RW_SIGMA = 0.02;
const INITIAL_BIAS_VAR = 0.25;
const MAX_BIAS_MS2 = 3.0;
const MAX_UNMOUNT_ACCEL_MS2 = 12.0;
const UNMOUNT_ACCEL_TAU_S = 0.8;
const MAX_PREDICT_DT_S = 5.0;
const MIN_VAR = 1e-6;
const CONSECUTIVE_REJECT_RESYNC = 3;

function clamp(val: number, minVal: number, maxVal: number): number {
  return Math.max(minVal, Math.min(maxVal, val));
}

export class SpeedKalmanFilter {
  private mode: FilterMode = 'unmounted';
  private v = 0;
  private second = 0;
  private p00 = 4.0;
  private p01 = 0;
  private p11 = 4.0;
  private lastAlongMs2 = 0;
  private hasGpsInit = false;
  private consecutiveRejects = 0;
  private lastRejectedSpeed: number | null = null;

  constructor(cfg: KohraConfig) {
    this.p11 = cfg.kf.accelSigmaNoMount * cfg.kf.accelSigmaNoMount;
  }

  reset(cfg: KohraConfig): void {
    this.mode = 'unmounted';
    this.v = 0;
    this.second = 0;
    this.p00 = 4.0;
    this.p01 = 0;
    this.p11 = cfg.kf.accelSigmaNoMount * cfg.kf.accelSigmaNoMount;
    this.lastAlongMs2 = 0;
    this.hasGpsInit = false;
    this.consecutiveRejects = 0;
    this.lastRejectedSpeed = null;
  }

  setMode(nextMode: FilterMode, cfg: KohraConfig): void {
    if (this.mode === nextMode) {
      return;
    }
    this.mode = nextMode;
    this.p01 = 0;
    if (nextMode === 'mounted') {
      this.second = 0;
      this.p11 = INITIAL_BIAS_VAR;
    } else {
      this.second = clamp(
        this.lastAlongMs2 - this.second,
        -MAX_UNMOUNT_ACCEL_MS2,
        MAX_UNMOUNT_ACCEL_MS2,
      );
      this.p11 = cfg.kf.accelSigmaNoMount * cfg.kf.accelSigmaNoMount;
    }
  }

  predictMounted(alongMs2: number, dtS: number, cfg: KohraConfig): void {
    this.lastAlongMs2 = alongMs2;
    if (dtS <= 0) {
      return;
    }
    const dt = Math.min(dtS, MAX_PREDICT_DT_S);
    const vNext = Math.max(0, this.v + (alongMs2 - this.second) * dt);

    const fp00 = this.p00 - dt * this.p01;
    const fp01 = this.p01 - dt * this.p11;
    const qa = cfg.kf.accelSigma * cfg.kf.accelSigma;
    const qb = BIAS_RW_SIGMA * BIAS_RW_SIGMA;

    this.p00 = Math.max(MIN_VAR, fp00 - dt * fp01 + qa * dt + (qb * dt * dt * dt) / 3);
    this.p01 = fp01 - (qb * dt * dt) / 2;
    this.p11 = Math.max(MIN_VAR, this.p11 + qb * dt);
    this.v = vNext;
  }

  predictUnmounted(dtS: number, cfg: KohraConfig): void {
    if (dtS <= 0) {
      return;
    }
    const dt = Math.min(dtS, MAX_PREDICT_DT_S);
    const phi = Math.exp(-dt / UNMOUNT_ACCEL_TAU_S);
    const bVa = UNMOUNT_ACCEL_TAU_S * (1 - phi);
    const vNext = Math.max(0, this.v + this.second * bVa);
    const aNext = phi * this.second;

    const sigmaA2 = cfg.kf.accelSigmaNoMount * cfg.kf.accelSigmaNoMount;
    const fp00 = this.p00 + bVa * this.p01;
    const fp01 = this.p01 + bVa * this.p11;

    const qVv =
      sigmaA2 *
      UNMOUNT_ACCEL_TAU_S *
      UNMOUNT_ACCEL_TAU_S *
      ((2 * dt) / UNMOUNT_ACCEL_TAU_S - 3 + 4 * phi - phi * phi);
    const qVa = sigmaA2 * UNMOUNT_ACCEL_TAU_S * (1 - phi) * (1 - phi);
    const qAa = sigmaA2 * (1 - phi * phi);

    this.p00 = Math.max(MIN_VAR, fp00 + bVa * fp01 + Math.max(0, qVv));
    this.p01 = phi * fp01 + qVa;
    this.p11 = Math.max(MIN_VAR, phi * phi * this.p11 + qAa);
    this.v = vNext;
    this.second = aNext;
  }

  updateGps(measMs: number, sigmaMs: number, gateNis: number): boolean {
    const r = sigmaMs * sigmaMs;
    if (!this.hasGpsInit) {
      this.v = Math.max(0, measMs);
      this.p00 = Math.max(MIN_VAR, r);
      this.p01 = 0;
      this.hasGpsInit = true;
      this.consecutiveRejects = 0;
      this.lastRejectedSpeed = null;
      return true;
    }

    const innov = measMs - this.v;
    const s = this.p00 + r;
    const nis = (innov * innov) / s;

    if (nis > gateNis) {
      if (
        this.lastRejectedSpeed !== null &&
        Math.abs(measMs - this.lastRejectedSpeed) <= 2 * sigmaMs
      ) {
        this.consecutiveRejects += 1;
      } else {
        this.consecutiveRejects = 1;
        this.lastRejectedSpeed = measMs;
      }

      if (this.consecutiveRejects >= CONSECUTIVE_REJECT_RESYNC) {
        this.v = Math.max(0, measMs);
        this.p00 = Math.max(MIN_VAR, r);
        this.p01 = 0;
        this.consecutiveRejects = 0;
        this.lastRejectedSpeed = null;
        return true;
      }
      return false;
    }

    this.consecutiveRejects = 0;
    this.lastRejectedSpeed = null;
    this.applyScalarMeasurement(measMs, r);
    return true;
  }

  updateZupt(zuptSigmaMs: number): void {
    this.applyScalarMeasurement(0, zuptSigmaMs * zuptSigmaMs);
  }

  forceZeroPin(zuptSigmaMs: number): void {
    this.v = 0;
    this.p00 = Math.max(MIN_VAR, zuptSigmaMs * zuptSigmaMs);
    this.p01 = 0;
    if (this.mode === 'unmounted') {
      this.second = 0;
    }
    this.consecutiveRejects = 0;
    this.lastRejectedSpeed = null;
  }

  speedMs(): number {
    return this.v;
  }

  lastAlong(): number {
    return this.lastAlongMs2;
  }

  accelMs2(): number {
    return this.mode === 'mounted' ? this.lastAlongMs2 - this.second : this.second;
  }

  private applyScalarMeasurement(measMs: number, r: number): void {
    const innov = measMs - this.v;
    const s = this.p00 + r;
    const k0 = this.p00 / s;
    const k1 = this.p01 / s;
    const oneMinusK0 = 1 - k0;

    const newP00 = oneMinusK0 * oneMinusK0 * this.p00 + k0 * k0 * r;
    const newP01 = oneMinusK0 * (this.p01 - k1 * this.p00) + k0 * k1 * r;
    const newP11 = k1 * k1 * this.p00 - 2 * k1 * this.p01 + this.p11 + k1 * k1 * r;

    this.v = Math.max(0, this.v + k0 * innov);
    const limit = this.mode === 'mounted' ? MAX_BIAS_MS2 : MAX_UNMOUNT_ACCEL_MS2;
    this.second = clamp(this.second + k1 * innov, -limit, limit);

    this.p00 = Math.max(MIN_VAR, newP00);
    this.p01 = newP01;
    this.p11 = Math.max(MIN_VAR, newP11);
  }
}
