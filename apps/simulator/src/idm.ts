import { config, type VehicleProfile } from '@kohra/core/contracts';
import { brakingOf, safeSpeedMs } from '@kohra/core/physics';

/**
 * Standard Intelligent Driver Model exponent (Treiber). Not a KOHRA threshold;
 * every numeric IDM parameter used below comes from `config.sim`.
 */
const IDM_DELTA = 4;

export interface IdmParams {
  readonly desiredMs: number;
  readonly headwayS: number;
  readonly accelMs2: number;
  readonly comfortBrakeMs2: number;
  readonly minGapM: number;
  readonly maxBrakeMs2: number;
}

export function idmParams(profile: VehicleProfile): IdmParams {
  return {
    desiredMs: profile === 'HEAVY' ? config.sim.heavyDesiredMs : config.sim.carDesiredMs,
    headwayS: config.sim.headwayS,
    accelMs2: config.sim.accelMs2,
    comfortBrakeMs2: config.sim.comfortBrakeMs2,
    minGapM: config.sim.minGapM,
    maxBrakeMs2: profile === 'HEAVY' ? config.sim.heavyMaxBrakeMs2 : config.sim.carMaxBrakeMs2,
  };
}

export function reactionS(profile: VehicleProfile): number {
  return config.phys.reactionS[profile];
}

/** IDM acceleration. `gapM` null means the road is treated as free (fog: leader unseen). */
export function idmAcceleration(
  speedMs: number,
  params: IdmParams,
  gapM: number | null,
  closingMs: number,
): number {
  const v = Math.max(0, speedMs);
  const v0 = Math.max(0.1, params.desiredMs);
  const free = 1 - (v / v0) ** IDM_DELTA;
  let acc = params.accelMs2 * free;
  if (gapM !== null) {
    const gap = Math.max(0.05, gapM);
    const sStar =
      params.minGapM +
      Math.max(
        0,
        v * params.headwayS +
          (v * closingMs) / (2 * Math.sqrt(params.accelMs2 * params.comfortBrakeMs2)),
      );
    acc = params.accelMs2 * (free - (sStar / gap) ** 2);
  }
  return Math.max(-params.maxBrakeMs2, Math.min(params.accelMs2, acc));
}

/**
 * Speed that stops short of `distanceM` using the profile's physics reaction and brake
 * (`safeSpeedMs`). Combined with fog safe speed for the KOHRA target.
 */
export function stopShortSpeedMs(distanceM: number, profile: VehicleProfile): number {
  return safeSpeedMs(Math.max(0, distanceM), brakingOf(profile));
}

export function kohraTargetSpeedMs(
  visibilityM: number,
  distToTailM: number,
  profile: VehicleProfile,
): number {
  const fogSafe = safeSpeedMs(Math.max(0, visibilityM), brakingOf(profile));
  const tailSafe = stopShortSpeedMs(distToTailM, profile);
  return Math.min(fogSafe, tailSafe);
}

/** Brake at `config.sim.kohraBrakeMs2` toward `targetMs`; never accelerate under KOHRA. */
export function kohraAcceleration(speedMs: number, targetMs: number, dtS: number): number {
  if (speedMs <= targetMs) return 0;
  const needed = (targetMs - speedMs) / Math.max(dtS, 1e-3);
  return Math.max(-config.sim.kohraBrakeMs2, needed);
}
