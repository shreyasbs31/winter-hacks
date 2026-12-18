import { z } from 'zod';
import { EpochMs, EventRoad, Gh5, Hz, LatLon } from './primitives';

export const ResponderEventType = z.enum(['TEAM_ON', 'TEAM_OFF']);
export type ResponderEventType = z.infer<typeof ResponderEventType>;

/**
 * Console → `kohra_revt` (TD 5). `id` is a ULID and `home` equals `gh5`.
 * Provisional (Q36): `road` uses the Event road shape, `note` is free text up to 140 characters,
 * `pos` has no GPS accuracy (a marker placed on the map), `until` is null on TEAM_OFF.
 */
export const ResponderEvent = z.strictObject({
  v: z.literal(1),
  id: Hz,
  type: ResponderEventType,
  t: EpochMs,
  gh5: Gh5,
  home: Gh5,
  pos: LatLon,
  road: EventRoad,
  note: z.string().max(140),
  until: EpochMs.nullable(),
});
export type ResponderEvent = z.infer<typeof ResponderEvent>;

/** Republished to `hz/{gh5}` with only `sts` added (TD 5, Q4). */
export const ResponderEventWithSts = ResponderEvent.and(z.strictObject({ sts: EpochMs }));
export type ResponderEventWithSts = z.infer<typeof ResponderEventWithSts>;
