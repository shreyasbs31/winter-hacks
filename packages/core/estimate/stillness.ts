import { config, type KohraConfig } from '@kohra/core/contracts';
import type { MotionSample } from './index';

export function sliceStillWindow(
  samples: readonly MotionSample[],
  windowS: number,
): readonly MotionSample[] {
  if (samples.length === 0) {
    return [];
  }
  let latestT = -Infinity;
  for (const s of samples) {
    if (s.tMs > latestT) {
      latestT = s.tMs;
    }
  }
  if (!Number.isFinite(latestT)) {
    return [];
  }
  const cutoff = latestT - windowS * 1000;
  return samples.filter((s) => s.tMs > cutoff);
}

export function evaluateStillness(
  samples: readonly MotionSample[],
  cfg: KohraConfig = config,
): boolean {
  const windowSamples = sliceStillWindow(samples, cfg.still.windowS);
  const count = windowSamples.length;
  if (count < 2) {
    return false;
  }

  let minT = Infinity;
  let maxT = -Infinity;
  let accSum = 0;
  let gyroSum = 0;
  const accMags: number[] = [];

  for (const s of windowSamples) {
    const accMag = Math.hypot(s.axMs2, s.ayMs2, s.azMs2);
    const gyroMag = Math.hypot(s.gxDegS, s.gyDegS, s.gzDegS);
    if (!Number.isFinite(accMag) || !Number.isFinite(gyroMag) || !Number.isFinite(s.tMs)) {
      return false;
    }
    if (s.tMs < minT) minT = s.tMs;
    if (s.tMs > maxT) maxT = s.tMs;
    accSum += accMag;
    gyroSum += gyroMag;
    accMags.push(accMag);
  }

  const spanMs = maxT - minT;
  const meanStepMs = spanMs / (count - 1);
  if (spanMs + meanStepMs < cfg.still.windowS * 1000 - 1e-6) {
    return false;
  }

  const accMean = accSum / count;
  let accSqDiff = 0;
  for (const m of accMags) {
    const diff = m - accMean;
    accSqDiff += diff * diff;
  }
  const accStd = Math.sqrt(accSqDiff / count);
  const gyroMean = gyroSum / count;

  return accStd < cfg.still.accStdMs2 && gyroMean < cfg.still.gyroDegS;
}
