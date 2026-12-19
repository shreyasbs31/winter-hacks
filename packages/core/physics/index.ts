import { config, type VehicleProfile } from '../contracts';

/** Reaction time (s) and braking deceleration (m/s²) of one vehicle (PRD 13, TD 22 `phys`). */
export interface Braking {
  readonly reactionS: number;
  readonly brakeMs2: number;
}

const KMH_PER_MS = 3.6;

export function kmhToMs(kmh: number): number {
  return kmh / KMH_PER_MS;
}

export function msToKmh(ms: number): number {
  return ms * KMH_PER_MS;
}

export function brakingOf(profile: VehicleProfile): Braking {
  return { reactionS: config.phys.reactionS[profile], brakeMs2: config.phys.brakeMs2[profile] };
}

/** Metres to stop from `speedMs`: v t + v² / 2a (PRD 13). */
export function stoppingDistanceM(speedMs: number, braking: Braking): number {
  return speedMs * braking.reactionS + (speedMs * speedMs) / (2 * braking.brakeMs2);
}

/** The speed (m/s) whose stopping distance equals `visibilityM`: a (−t + √(t² + 2D/a)) (PRD 13). */
export function safeSpeedMs(visibilityM: number, braking: Braking): number {
  const t = braking.reactionS;
  const a = braking.brakeMs2;
  return a * (-t + Math.sqrt(t * t + (2 * visibilityM) / a));
}

/**
 * Safe speed for the screen (FR-SPD-02, TD 9.5): the largest multiple of `advice.stepKmh` whose
 * stopping distance fits within the visibility, capped at the mapped limit when there is one.
 * Not clipped to the spoken range (Q15). The step is checked with `stoppingDistanceM` because the
 * square root can land a hair under an exact step: a car at exactly its 20 km/h stopping
 * distance would otherwise show 15.
 */
export function safeSpeedKmh(
  visibilityM: number,
  braking: Braking,
  limitKmh: number | null,
): number {
  const step = config.advice.stepKmh;
  const fits = (n: number): boolean => stoppingDistanceM(kmhToMs(n * step), braking) <= visibilityM;
  let n = Math.max(0, Math.floor(msToKmh(safeSpeedMs(visibilityM, braking)) / step));
  if (fits(n + 1)) n += 1;
  else if (n > 0 && !fits(n)) n -= 1;
  const rounded = n * step;
  return limitKmh === null ? rounded : Math.min(rounded, limitKmh);
}
