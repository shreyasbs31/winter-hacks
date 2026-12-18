import { z } from 'zod';
import { EpochMs, Lat, Lon } from './primitives';

export const SimVehicleStatus = z.enum(['DRIVING', 'ALERTED', 'STOPPED', 'CRASHED']);
export type SimVehicleStatus = z.infer<typeof SimVehicleStatus>;

export const SimVehicle = z.strictObject({
  i: z.number().int().nonnegative(),
  lat: Lat,
  lon: Lon,
  spd: z.number().nonnegative(),
  equipped: z.boolean(),
  status: SimVehicleStatus,
});
export type SimVehicle = z.infer<typeof SimVehicle>;

/** Simulator → console on `sim/{runId}` (TD 5) plus `v: 1` (provisional Q5). `kohra` is false for the twin run. */
export const SimFrame = z.strictObject({
  v: z.literal(1),
  run: z.string().min(1),
  kohra: z.boolean(),
  t: EpochMs,
  vehicles: z.array(SimVehicle),
});
export type SimFrame = z.infer<typeof SimFrame>;

/**
 * Console (admins) → simulator on `simctl` (TD 5) plus `v: 1` (Q5).
 * `adoption` is the percentage of equipped vehicles; TD 13.2 lists levels 0, 10, 30, 60, 100 (Q45).
 */
export const SimCommand = z.strictObject({
  v: z.literal(1),
  cmd: z.enum(['start', 'stop', 'reset']),
  scenario: z.string().min(1),
  adoption: z.number().min(0).max(100),
  seed: z.number().int(),
});
export type SimCommand = z.infer<typeof SimCommand>;
