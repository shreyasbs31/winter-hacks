import { z } from 'zod';
import { EpochMs } from './primitives';

/** Visibility bands (FR-SPD-07, provisional Q31): CLEAR is over 1,000 m. */
export const VisibilityLevel = z.enum(['CLEAR', 'SHALLOW', 'MODERATE', 'DENSE', 'VERY_DENSE']);
export type VisibilityLevel = z.infer<typeof VisibilityLevel>;

const VisibilityAt = z.strictObject({
  vis: z.number().nonnegative(),
  level: VisibilityLevel,
  at: EpochMs,
});

const VisibilityOutlookStep = z.strictObject({
  t: EpochMs,
  vis: z.number().nonnegative(),
  level: VisibilityLevel,
});

/**
 * `GET /api/v1/visibility?lat=&lon=` (TD 6). `vis` in metres. `worst3h` feeds the P1 outlook
 * banner; the P0 app reads only `now` (Q31).
 */
export const VisibilityResponse = z.strictObject({
  cell: z.string().min(1),
  now: VisibilityAt,
  outlook: z.array(VisibilityOutlookStep),
  worst3h: z.strictObject({ level: VisibilityLevel, from: EpochMs, to: EpochMs }),
  source: z.string().min(1),
});
export type VisibilityResponse = z.infer<typeof VisibilityResponse>;

/** `GET /api/v1/time` (TD 6): server time in ms, for the clock offset (TD 8.8). */
export const TimeResponse = z.strictObject({ now: EpochMs });
export type TimeResponse = z.infer<typeof TimeResponse>;
