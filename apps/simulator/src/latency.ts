import { config } from '@kohra/core/contracts';
import type { Rng } from './rng';

const Z95 = 1.6448536269514722;

export interface LogNormalFit {
  readonly mu: number;
  readonly sigma: number;
}

/** Fit a log-normal so the median is p50 and the 95th percentile is p95 (TD 13.2). */
export function fitLatencyLogNormal(
  p50Ms: number = config.sim.latencyP50Ms,
  p95Ms: number = config.sim.latencyP95Ms,
): LogNormalFit {
  const mu = Math.log(Math.max(1, p50Ms));
  const sigma = Math.max(1e-6, (Math.log(Math.max(p50Ms + 1, p95Ms)) - mu) / Z95);
  return { mu, sigma };
}

export function sampleLatencyMs(rng: Rng, fit: LogNormalFit = fitLatencyLogNormal()): number {
  const z = rng.normal();
  return Math.max(1, Math.round(Math.exp(fit.mu + fit.sigma * z)));
}
