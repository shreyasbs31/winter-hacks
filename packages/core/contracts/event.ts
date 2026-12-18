import { z } from 'zod';
import {
  ClusterId,
  CrashFlags,
  EpochMs,
  EventFlags,
  EventRef,
  EventRoad,
  Gh5,
  Heading,
  Hz,
  Pos,
  VehicleProfile,
} from './primitives';

/**
 * Fields every event carries (TD 5 example). Nullability per type follows the TD 5
 * "Required fields by event type" table; fields it does not mention follow Q43.
 */
const common = {
  v: z.literal(1),
  home: Gh5,
  t: EpochMs,
  gh5: Gh5,
  pos: Pos,
  spd: z.number().nonnegative(),
  hdg: Heading,
  prof: VehicleProfile,
  app: z.string().min(1),
  spdBefore: z.number().nonnegative().nullable(),
  decel: z.number().nonnegative().nullable(),
  flags: EventFlags,
};

/** Beacon events carry the phone's own hazard id and its sequence (TD 5). */
const beacon = {
  ...common,
  hz: Hz,
  seq: z.number().int().nonnegative(),
  ref: ClusterId.nullable(),
};

export const EventHardBrake = z.strictObject({
  ...beacon,
  type: z.literal('HARD_BRAKE'),
  road: EventRoad,
  decel: z.number().nonnegative(),
});

export const EventStopped = z.strictObject({
  ...beacon,
  type: z.literal('STOPPED'),
  road: EventRoad,
  spdBefore: z.number().nonnegative(),
});

export const EventCrash = z.strictObject({
  ...beacon,
  type: z.literal('CRASH'),
  road: EventRoad.nullable(),
  flags: CrashFlags,
});

export const EventResumed = z.strictObject({
  ...beacon,
  type: z.literal('RESUMED'),
  road: EventRoad.nullable(),
});

/** `pos` is the stop point, not the phone's current position (TD 5). */
export const EventHeartbeat = z.strictObject({
  ...beacon,
  type: z.literal('HEARTBEAT'),
  road: EventRoad,
});

/** `hz` is the crash hazard, `seq` its next value (TD 5). */
export const EventSosOk = z.strictObject({
  ...beacon,
  type: z.literal('SOS_OK'),
  road: EventRoad.nullable(),
});

export const EventSosHelp = z.strictObject({
  ...beacon,
  type: z.literal('SOS_HELP'),
  road: EventRoad.nullable(),
});

/** Queue events have no hazard of their own: `hz` and `seq` are null, `ref` is required (TD 5). */
const queue = {
  ...common,
  hz: z.null(),
  seq: z.null(),
  ref: EventRef,
  road: EventRoad,
};

export const EventQueueJoin = z.strictObject({ ...queue, type: z.literal('QUEUE_JOIN') });
export const EventQueuePos = z.strictObject({ ...queue, type: z.literal('QUEUE_POS') });

/** Phone → cloud event (TD 5), a discriminated union on `type` (Q1). */
export const Event = z.discriminatedUnion('type', [
  EventHardBrake,
  EventStopped,
  EventCrash,
  EventResumed,
  EventHeartbeat,
  EventSosOk,
  EventSosHelp,
  EventQueueJoin,
  EventQueuePos,
]);
export type Event = z.infer<typeof Event>;
export type EventType = Event['type'];

/** Types published on `evt/{gh5}` (fast path, TD 5). */
export const EvtTopicEventType = z.enum(['HARD_BRAKE', 'STOPPED', 'CRASH', 'RESUMED']);
export type EvtTopicEventType = z.infer<typeof EvtTopicEventType>;

/** Types published on the state rule's Basic Ingest topic (TD 5). */
export const StateRuleEventType = z.enum([
  'QUEUE_JOIN',
  'QUEUE_POS',
  'HEARTBEAT',
  'SOS_OK',
  'SOS_HELP',
]);
export type StateRuleEventType = z.infer<typeof StateRuleEventType>;

/** Every rule adds server time `sts` (TD 5). */
export const EventWithSts = Event.and(z.strictObject({ sts: EpochMs }));
export type EventWithSts = z.infer<typeof EventWithSts>;

/** Stream and state rules also add `did` from `clientid()`; this never reaches a follower (TD 5). */
export const EventWithDid = Event.and(z.strictObject({ sts: EpochMs, did: z.string().min(1) }));
export type EventWithDid = z.infer<typeof EventWithDid>;
