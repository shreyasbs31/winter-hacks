import type { MotionSample, Vec3 } from './index';

const MAX_INTERP_GAP_MS = 500;

function isValidMotionSample(s: MotionSample): boolean {
  return (
    Number.isFinite(s.axMs2) &&
    Number.isFinite(s.ayMs2) &&
    Number.isFinite(s.azMs2) &&
    Number.isFinite(s.gxDegS) &&
    Number.isFinite(s.gyDegS) &&
    Number.isFinite(s.gzDegS) &&
    Number.isFinite(s.tMs)
  );
}

function lerp(a: number, b: number, alpha: number): number {
  return a + (b - a) * alpha;
}

function interpolateSample(prev: MotionSample, next: MotionSample, tMs: number): MotionSample {
  const span = next.tMs - prev.tMs;
  const alpha = span > 0 ? Math.max(0, Math.min(1, (tMs - prev.tMs) / span)) : 1;
  return {
    axMs2: lerp(prev.axMs2, next.axMs2, alpha),
    ayMs2: lerp(prev.ayMs2, next.ayMs2, alpha),
    azMs2: lerp(prev.azMs2, next.azMs2, alpha),
    gxDegS: lerp(prev.gxDegS, next.gxDegS, alpha),
    gyDegS: lerp(prev.gyDegS, next.gyDegS, alpha),
    gzDegS: lerp(prev.gzDegS, next.gzDegS, alpha),
    tMs,
  };
}

export class MotionBuffer {
  private readonly capacity: number;
  private readonly dtMs: number;
  private samples: MotionSample[] = [];
  private prevRaw: MotionSample | null = null;
  private gridOriginMs = 0;
  private nextGridIndex = 0;

  constructor(hz: number, bufferSeconds: number) {
    this.capacity = Math.max(1, Math.round(hz * bufferSeconds));
    this.dtMs = 1000 / Math.max(1, hz);
  }

  pushRaw(sample: MotionSample): readonly MotionSample[] {
    if (!isValidMotionSample(sample)) {
      return [];
    }
    if (this.prevRaw === null) {
      this.prevRaw = sample;
      this.gridOriginMs = sample.tMs;
      this.nextGridIndex = 1;
      this.append(sample);
      return [sample];
    }
    if (sample.tMs <= this.prevRaw.tMs) {
      return [];
    }

    const gapMs = sample.tMs - this.prevRaw.tMs;
    if (gapMs > MAX_INTERP_GAP_MS) {
      this.prevRaw = sample;
      this.gridOriginMs = sample.tMs;
      this.nextGridIndex = 1;
      this.append(sample);
      return [sample];
    }

    const emitted: MotionSample[] = [];
    let gridT = this.gridOriginMs + this.nextGridIndex * this.dtMs;
    while (gridT <= sample.tMs + 1e-6) {
      const clampedT = Math.min(gridT, sample.tMs);
      const resampled = interpolateSample(this.prevRaw, sample, clampedT);
      this.append(resampled);
      emitted.push(resampled);
      this.nextGridIndex += 1;
      gridT = this.gridOriginMs + this.nextGridIndex * this.dtMs;
    }
    this.prevRaw = sample;
    return emitted;
  }

  recent(windowS: number): readonly MotionSample[] {
    const latest = this.samples[this.samples.length - 1];
    if (latest === undefined) {
      return [];
    }
    const cutoff = latest.tMs - windowS * 1000;
    let firstIdx = this.samples.length;
    for (let i = this.samples.length - 1; i >= 0; i -= 1) {
      const item = this.samples[i];
      if (item === undefined || item.tMs <= cutoff) {
        break;
      }
      firstIdx = i;
    }
    return this.samples.slice(firstIdx);
  }

  meanAccelInRange(startMs: number, endMs: number): Vec3 | null {
    let sx = 0;
    let sy = 0;
    let sz = 0;
    let count = 0;
    for (const s of this.samples) {
      if (s.tMs >= startMs && s.tMs <= endMs) {
        sx += s.axMs2;
        sy += s.ayMs2;
        sz += s.azMs2;
        count += 1;
      }
    }
    if (count === 0) {
      return null;
    }
    return { x: sx / count, y: sy / count, z: sz / count };
  }

  reset(): void {
    this.samples = [];
    this.prevRaw = null;
    this.gridOriginMs = 0;
    this.nextGridIndex = 0;
  }

  private append(sample: MotionSample): void {
    this.samples.push(sample);
    if (this.samples.length > this.capacity) {
      this.samples.splice(0, this.samples.length - this.capacity);
    }
  }
}
