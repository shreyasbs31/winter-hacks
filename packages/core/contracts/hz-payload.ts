import { z } from 'zod';
import { EventWithSts } from './event';
import { ResponderEventWithSts } from './responder';

function rejectDeviceId(input: unknown): unknown {
  if (typeof input === 'object' && input !== null && 'did' in input) {
    throw new Error('a payload on hz/{gh5} must never carry did (TD 5)');
  }
  return input;
}

/** What a follower receives on `hz/{gh5}`: an Event or a ResponderEvent plus `sts`, never `did` (TD 5). */
export const HzPayload = z.preprocess(
  rejectDeviceId,
  z.union([EventWithSts, ResponderEventWithSts]),
);
export type HzPayload = z.infer<typeof HzPayload>;
