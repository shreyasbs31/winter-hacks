import { z } from 'zod';
import { AlertLevel, EpochMs, EventRef, Gh5 } from './primitives';

export const AckSource = z.enum(['fast', 'state', 'cache']);
export type AckSource = z.infer<typeof AckSource>;

/**
 * Ack (phone → `kohra_ack`, TD 5): what was alerted (`ref`, `home`), the triggering event time
 * `et`, receive time `rx`, audio start `play`, source, distance (m), speed (m/s), visibility (m)
 * and level. Alert latency = `play - et`, from `src = fast` acks only (TD 17.1).
 */
export const Ack = z.strictObject({
  v: z.literal(1),
  ref: EventRef,
  home: Gh5,
  et: EpochMs,
  rx: EpochMs,
  play: EpochMs,
  src: AckSource,
  dist: z.number().nonnegative(),
  spd: z.number().nonnegative(),
  vis: z.number().nonnegative(),
  lvl: AlertLevel,
  gh5: Gh5,
});
export type Ack = z.infer<typeof Ack>;

/** Ack as the stream receives it: the rule adds `did` and `sts` (TD 5). */
export const AckWithDid = Ack.and(z.strictObject({ did: z.string().min(1), sts: EpochMs }));
export type AckWithDid = z.infer<typeof AckWithDid>;
