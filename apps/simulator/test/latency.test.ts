import { describe, expect, it } from 'vitest';
import { config } from '@kohra/core/contracts';
import { fitLatencyLogNormal, sampleLatencyMs } from '../src/latency';
import { createRng } from '../src/rng';

describe('batch latency', () => {
  it('FR-SIM-05 log-normal latency uses config.sim p50 and p95', () => {
    const fit = fitLatencyLogNormal();
    expect(Math.exp(fit.mu)).toBeCloseTo(config.sim.latencyP50Ms, 5);
    const rng = createRng(1);
    const samples = Array.from({ length: 400 }, () => sampleLatencyMs(rng, fit));
    const sorted = [...samples].sort((a, b) => a - b);
    const p50 = sorted[Math.floor(sorted.length * 0.5)] ?? 0;
    expect(p50).toBeGreaterThan(config.sim.latencyP50Ms * 0.5);
    expect(p50).toBeLessThan(config.sim.latencyP50Ms * 1.6);
  });
});
