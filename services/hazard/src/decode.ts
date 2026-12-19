import { kmhToMs } from '@kohra/core/physics';
import {
  AckWithDid,
  EventWithDid,
  Gh5,
  ResponderEventWithSts,
  config,
  type EventType,
} from '@kohra/core/contracts';
import type { Accepted, DecodedRecord, RawRecord, StageFlags } from './types';

const MS_PER_S = 1000;

/** Late window for one stream record (TD 10.5, Q22). */
function maxAgeS(type: EventType | 'ACK' | 'TEAM_ON' | 'TEAM_OFF'): number {
  switch (type) {
    case 'HARD_BRAKE':
    case 'QUEUE_JOIN':
    case 'QUEUE_POS':
      return config.late.brakeMaxS;
    case 'STOPPED':
    case 'CRASH':
    case 'HEARTBEAT':
    case 'RESUMED':
      return config.late.stopMaxS;
    case 'SOS_OK':
    case 'SOS_HELP':
    case 'TEAM_ON':
    case 'TEAM_OFF':
      return config.late.routineMaxS;
    case 'ACK':
      return config.late.ackMaxS;
  }
}

/** Kept when the device clock is at most `val.maxClockSkewS` ahead, and not past the late window. */
function timeOk(t: number, sts: number, type: EventType | 'ACK' | 'TEAM_ON' | 'TEAM_OFF'): boolean {
  if (t - sts > config.val.maxClockSkewS * MS_PER_S) return false;
  return sts - t <= maxAgeS(type) * MS_PER_S;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function payloadHome(value: unknown): string | null {
  if (!isRecord(value) || typeof value.home !== 'string') return null;
  const parsed = Gh5.safeParse(value.home);
  return parsed.success ? parsed.data : null;
}

function flagsOk(event: EventWithDid, flags: StageFlags): boolean {
  if (event.flags.sim && !flags.simulation) return false;
  if (event.flags.test && !flags.testAreas) return false;
  return true;
}

/** STOPPED must have come from `stop.priorSpeedKmh`, or `test.stopPriorSpeedKmh` in a test area. */
function stoppedOk(event: EventWithDid, flags: StageFlags): boolean {
  if (event.type !== 'STOPPED') return true;
  const kmh =
    event.flags.test && flags.testAreas ? config.test.stopPriorSpeedKmh : config.stop.priorSpeedKmh;
  return event.spdBefore >= kmhToMs(kmh);
}

type Classified =
  | { readonly kind: 'ok'; readonly accepted: Accepted }
  | { readonly kind: 'invalid' }
  | { readonly kind: 'late' };

function classify(value: unknown, flags: StageFlags): Classified {
  if (!isRecord(value)) return { kind: 'invalid' };
  const type = value.type;
  if (type === 'TEAM_ON' || type === 'TEAM_OFF') {
    const parsed = ResponderEventWithSts.safeParse(value);
    if (!parsed.success) return { kind: 'invalid' };
    return timeOk(parsed.data.t, parsed.data.sts, parsed.data.type)
      ? { kind: 'ok', accepted: { kind: 'team', event: parsed.data } }
      : { kind: 'late' };
  }
  if (typeof type === 'string') {
    const parsed = EventWithDid.safeParse(value);
    if (!parsed.success || !flagsOk(parsed.data, flags) || !stoppedOk(parsed.data, flags)) {
      return { kind: 'invalid' };
    }
    return timeOk(parsed.data.t, parsed.data.sts, parsed.data.type)
      ? { kind: 'ok', accepted: { kind: 'phone', event: parsed.data } }
      : { kind: 'late' };
  }
  const parsed = AckWithDid.safeParse(value);
  if (!parsed.success) return { kind: 'invalid' };
  return timeOk(parsed.data.et, parsed.data.sts, 'ACK')
    ? { kind: 'ok', accepted: { kind: 'ack', ack: parsed.data } }
    : { kind: 'late' };
}

function homeOf(accepted: Accepted): string {
  if (accepted.kind === 'phone') return accepted.event.home;
  if (accepted.kind === 'ack') return accepted.ack.home;
  return accepted.event.home;
}

/**
 * One Kinesis record (TD 10.1). Invalid and late records are dropped and counted.
 * A record whose `home` is not the stream partition key is invalid: the rule's key is `${home}`.
 */
export function decodeRecord(raw: RawRecord, flags: StageFlags): DecodedRecord {
  let value: unknown;
  try {
    value = JSON.parse(raw.json) as unknown;
  } catch {
    value = undefined;
  }
  const hinted =
    payloadHome(value) ?? (Gh5.safeParse(raw.partitionKey).success ? raw.partitionKey : null);
  const classified = classify(value, flags);
  if (classified.kind !== 'ok') return { home: hinted, accepted: null, drop: classified.kind };
  const home = homeOf(classified.accepted);
  if (home !== raw.partitionKey) return { home: hinted, accepted: null, drop: 'invalid' };
  return { home, accepted: classified.accepted, drop: null };
}

export function decodeRecords(records: readonly RawRecord[], flags: StageFlags): DecodedRecord[] {
  return records.map((raw) => decodeRecord(raw, flags));
}
