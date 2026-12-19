import type { KohraConfig } from '@kohra/core/contracts';
import type { MotionSample, MountCalibrationState, Vec3 } from './index';
import type { MotionBuffer } from './motion-buffer';
import {
  ZERO_VEC3,
  angleBetweenDeg,
  vecAdd,
  vecDot,
  vecNorm,
  vecNormalize,
  vecReject,
  vecScale,
} from './vec3';

interface CalSample {
  readonly ah: Vec3;
  readonly g: number;
}

export type CalibrationTransition = 'none' | 'down_learned' | 'calibrated' | 'reset';

const MAX_CAL_PAIRS = 60;
const MIN_GRAVITY_NORM_MS2 = 1.0;

export class MountCalibrator {
  private state: MountCalibrationState = { kind: 'unmounted' };
  private checkStillSinceMs: number | null = null;
  private driftSinceMs: number | null = null;
  private stillRefreshSinceMs: number | null = null;
  private refreshAccSum: Vec3 = ZERO_VEC3;
  private refreshCount = 0;
  private pairs: CalSample[] = [];
  private recentGpsAccel: { readonly accelMs2: number; readonly atMs: number } | null = null;

  current(): MountCalibrationState {
    return this.state;
  }

  startMountCheck(nowMs: number): MountCalibrationState {
    this.resetInternalAccumulators();
    this.state = {
      kind: 'checking',
      startedAtMs: nowMs,
      sampleCount: 0,
    };
    return this.state;
  }

  skipMountCheck(): MountCalibrationState {
    this.resetInternalAccumulators();
    this.state = { kind: 'unmounted' };
    return this.state;
  }

  reset(): void {
    this.skipMountCheck();
  }

  onMotionSample(
    sample: MotionSample,
    still: boolean,
    allowStillRefresh: boolean,
    buffer: MotionBuffer,
    cfg: KohraConfig,
  ): CalibrationTransition {
    const acc: Vec3 = { x: sample.axMs2, y: sample.ayMs2, z: sample.azMs2 };

    if (this.state.kind === 'checking') {
      const nextCount = this.state.sampleCount + 1;
      this.state = {
        kind: 'checking',
        startedAtMs: this.state.startedAtMs,
        sampleCount: nextCount,
      };
      if (still) {
        if (this.checkStillSinceMs === null) {
          this.checkStillSinceMs = Math.max(
            this.state.startedAtMs,
            sample.tMs - cfg.still.windowS * 1000,
          );
        }
      } else {
        this.checkStillSinceMs = null;
      }

      const dtMs = 1000 / Math.max(1, cfg.motion.hz);
      const elapsedMs = sample.tMs - this.state.startedAtMs;
      const checkMs = cfg.mount.checkS * 1000;
      if (elapsedMs + dtMs >= checkMs - 1e-6) {
        if (still && this.checkStillSinceMs !== null) {
          const meanAcc = buffer.meanAccelInRange(this.checkStillSinceMs, sample.tMs);
          const uz = meanAcc === null ? null : vecNormalize(meanAcc);
          if (uz !== null) {
            this.resetInternalAccumulators();
            this.state = {
              kind: 'down_only',
              uz,
              sampleCount: 0,
              r2: 0,
            };
            return 'down_learned';
          }
        }
        if (elapsedMs + dtMs >= checkMs * 2 - 1e-6) {
          this.skipMountCheck();
          return 'reset';
        }
      }
      return 'none';
    }

    if (this.state.kind !== 'down_only' && this.state.kind !== 'calibrated') {
      return 'none';
    }

    const dtMs = 1000 / Math.max(1, cfg.motion.hz);
    const accForDrift = this.gravityEstimate(acc, sample.tMs);
    const accNorm = vecNorm(accForDrift);
    if (accNorm > MIN_GRAVITY_NORM_MS2) {
      const driftDeg = angleBetweenDeg(accForDrift, this.state.uz);
      if (driftDeg > cfg.cal.resetDeg) {
        this.resetStillRefresh();
        if (this.driftSinceMs === null) {
          this.driftSinceMs = sample.tMs;
        } else if (sample.tMs - this.driftSinceMs + dtMs >= cfg.cal.resetHoldS * 1000 - 1e-6) {
          this.skipMountCheck();
          return 'reset';
        }
        return 'none';
      }
      this.driftSinceMs = null;
    }

    if (still && allowStillRefresh) {
      if (this.stillRefreshSinceMs === null) {
        this.stillRefreshSinceMs = sample.tMs;
        this.refreshAccSum = acc;
        this.refreshCount = 1;
      } else {
        this.refreshAccSum = vecAdd(this.refreshAccSum, acc);
        this.refreshCount += 1;
      }

      if (sample.tMs - this.stillRefreshSinceMs + dtMs >= cfg.cal.stillRefreshS * 1000 - 1e-6) {
        const uzNew = vecNormalize(vecScale(this.refreshAccSum, 1 / this.refreshCount));
        if (uzNew !== null) {
          this.updateDownAxis(uzNew);
        }
        this.stillRefreshSinceMs = sample.tMs;
        this.refreshAccSum = ZERO_VEC3;
        this.refreshCount = 0;
      }
    } else {
      this.resetStillRefresh();
    }

    return 'none';
  }

  recordGpsAccelSample(tMs: number, gAccelMs2: number): void {
    if (Number.isFinite(gAccelMs2)) {
      this.recentGpsAccel = { accelMs2: gAccelMs2, atMs: tMs };
    }
  }

  recordGpsInterval(
    startMs: number,
    endMs: number,
    gAccelMs2: number,
    buffer: MotionBuffer,
    cfg: KohraConfig,
  ): CalibrationTransition {
    if (this.state.kind !== 'down_only') {
      return 'none';
    }
    if (!Number.isFinite(gAccelMs2) || Math.abs(gAccelMs2) <= cfg.cal.minAbsAccel) {
      return 'none';
    }
    const meanAcc = buffer.meanAccelInRange(startMs, endMs);
    if (meanAcc === null) {
      return 'none';
    }

    const ah = vecReject(meanAcc, this.state.uz);
    this.pairs.push({ ah, g: gAccelMs2 });
    if (this.pairs.length > MAX_CAL_PAIRS) {
      this.pairs.splice(0, this.pairs.length - MAX_CAL_PAIRS);
    }

    const fit = this.computeForwardFit();
    if (this.pairs.length >= cfg.cal.minSamples && fit.r2 >= cfg.cal.minR2 && fit.ux !== null) {
      this.resetStillRefresh();
      this.driftSinceMs = null;
      this.state = {
        kind: 'calibrated',
        uz: this.state.uz,
        ux: fit.ux,
        r2: fit.r2,
      };
      return 'calibrated';
    }

    this.state = {
      kind: 'down_only',
      uz: this.state.uz,
      sampleCount: this.pairs.length,
      r2: fit.r2,
    };
    return 'none';
  }

  private gravityEstimate(acc: Vec3, tMs: number): Vec3 {
    if (
      this.state.kind !== 'calibrated' ||
      this.recentGpsAccel === null ||
      tMs - this.recentGpsAccel.atMs > 2500
    ) {
      return acc;
    }
    return vecAdd(acc, vecScale(this.state.ux, -this.recentGpsAccel.accelMs2));
  }

  private updateDownAxis(uzNew: Vec3): void {
    if (this.state.kind === 'down_only') {
      this.state = {
        kind: 'down_only',
        uz: uzNew,
        sampleCount: this.state.sampleCount,
        r2: this.state.r2,
      };
      return;
    }
    if (this.state.kind === 'calibrated') {
      const uxProj = vecReject(this.state.ux, uzNew);
      const uxOrtho = vecNormalize(uxProj) ?? this.state.ux;
      this.state = {
        kind: 'calibrated',
        uz: uzNew,
        ux: uxOrtho,
        r2: this.state.r2,
      };
    }
  }

  private computeForwardFit(): { readonly ux: Vec3 | null; readonly r2: number } {
    if (this.pairs.length < 2) {
      return { ux: null, r2: 0 };
    }
    let sumGG = 0;
    let sumAhSq = 0;
    let sumAhG: Vec3 = ZERO_VEC3;

    for (const pair of this.pairs) {
      sumGG += pair.g * pair.g;
      sumAhSq += vecDot(pair.ah, pair.ah);
      sumAhG = vecAdd(sumAhG, vecScale(pair.ah, pair.g));
    }

    if (sumGG <= 1e-9 || sumAhSq <= 1e-9) {
      return { ux: null, r2: 0 };
    }

    const ux = vecNormalize(vecScale(sumAhG, 1 / sumGG));
    if (ux === null) {
      return { ux: null, r2: 0 };
    }

    const r2Vec = vecDot(sumAhG, sumAhG) / (sumGG * sumAhSq);
    let ssResUnit = 0;
    for (const pair of this.pairs) {
      const pred = vecDot(pair.ah, ux);
      const err = pair.g - pred;
      ssResUnit += err * err;
    }
    const r2Unit = 1 - ssResUnit / sumGG;
    const r2 = Math.max(0, Math.min(1, Math.min(r2Vec, r2Unit)));
    return { ux, r2 };
  }

  private resetStillRefresh(): void {
    this.stillRefreshSinceMs = null;
    this.refreshAccSum = ZERO_VEC3;
    this.refreshCount = 0;
  }

  private resetInternalAccumulators(): void {
    this.checkStillSinceMs = null;
    this.driftSinceMs = null;
    this.recentGpsAccel = null;
    this.resetStillRefresh();
    this.pairs = [];
  }
}
