import {
  Event,
  type ClusterId,
  type EventFlags,
  type EventRef,
  type EventRoad,
  type Gh5,
  type Hz,
  type Pos,
  type VehicleProfile,
} from '@kohra/core/contracts';
import type { EstimateSnapshot } from '@kohra/core/estimate';
import type { MatchSnapshot } from '@kohra/core/match';

export interface EventContext {
  readonly nowMs: number;
  readonly gh5: Gh5;
  readonly pos: Pos;
  readonly estimate: EstimateSnapshot;
  readonly match: MatchSnapshot;
  readonly profile: VehicleProfile;
  readonly fogMode: boolean;
  readonly sim: boolean;
  readonly appVersion: string;
}

export type EventSpec =
  | {
      readonly type: 'HARD_BRAKE';
      readonly hz: Hz;
      readonly seq: number;
      readonly ref: ClusterId | null;
      readonly home: Gh5;
      readonly road: EventRoad;
      readonly decel: number;
      readonly spdBefore: number | null;
    }
  | {
      readonly type: 'STOPPED';
      readonly hz: Hz;
      readonly seq: number;
      readonly ref: ClusterId | null;
      readonly home: Gh5;
      readonly gh5: Gh5;
      readonly pos: Pos;
      readonly road: EventRoad;
      readonly spdBefore: number;
      readonly decel: number;
      readonly gradual: boolean;
    }
  | {
      readonly type: 'CRASH';
      readonly hz: Hz;
      readonly seq: number;
      readonly ref: ClusterId | null;
      readonly home: Gh5;
      readonly road: EventRoad | null;
      readonly spdBefore: number | null;
      readonly manual: boolean;
    }
  | {
      readonly type: 'RESUMED';
      readonly hz: Hz;
      readonly seq: number;
      readonly ref: ClusterId | null;
      readonly home: Gh5;
      readonly road: EventRoad | null;
    }
  | {
      readonly type: 'HEARTBEAT';
      readonly hz: Hz;
      readonly seq: number;
      readonly ref: ClusterId | null;
      readonly home: Gh5;
      readonly pos: Pos;
      readonly road: EventRoad;
    }
  | {
      readonly type: 'SOS_OK' | 'SOS_HELP';
      readonly hz: Hz;
      readonly seq: number;
      readonly ref: ClusterId | null;
      readonly home: Gh5;
      readonly road: EventRoad | null;
    }
  | {
      readonly type: 'QUEUE_JOIN' | 'QUEUE_POS';
      readonly ref: EventRef;
      readonly home: Gh5;
      readonly road: EventRoad;
      readonly spdBefore: number | null;
      readonly decel: number | null;
    };

export function normalizeHeading(deg: number): number {
  if (!Number.isFinite(deg)) return 0;
  const wrapped = ((deg % 360) + 360) % 360;
  return wrapped === 0 ? 0 : wrapped;
}

export function resolveHeading(ctx: EventContext, lastMovingHeadingDeg: number | null): number {
  if (ctx.estimate.headingDeg !== null) return normalizeHeading(ctx.estimate.headingDeg);
  if (lastMovingHeadingDeg !== null) return lastMovingHeadingDeg;
  if (ctx.match.match !== null) return normalizeHeading(ctx.match.match.segmentHeadingDeg);
  return 0;
}

function buildFlags(ctx: EventContext, gradual: boolean): EventFlags {
  return {
    noMotion: !ctx.estimate.hasMotion,
    noMount: !ctx.estimate.mountCalibrated,
    gradual,
    fog: ctx.fogMode,
    sim: ctx.sim,
    test: ctx.match.inTestArea,
  };
}

export function buildEvent(
  ctx: EventContext,
  spec: EventSpec,
  lastMovingHeadingDeg: number | null,
): Event {
  const base = {
    v: 1 as const,
    home: spec.home,
    t: Math.max(0, Math.round(ctx.nowMs)),
    gh5: spec.type === 'STOPPED' ? spec.gh5 : ctx.gh5,
    pos: spec.type === 'STOPPED' || spec.type === 'HEARTBEAT' ? spec.pos : ctx.pos,
    spd: Math.max(0, ctx.estimate.vEstMs),
    hdg: resolveHeading(ctx, lastMovingHeadingDeg),
    prof: ctx.profile,
    app: ctx.appVersion,
  };
  const gradual = spec.type === 'STOPPED' ? spec.gradual : false;
  const baseFlags = buildFlags(ctx, gradual);

  switch (spec.type) {
    case 'HARD_BRAKE':
      return Event.parse({
        ...base,
        type: 'HARD_BRAKE',
        hz: spec.hz,
        seq: spec.seq,
        ref: spec.ref,
        road: spec.road,
        spdBefore: spec.spdBefore === null ? null : Math.max(0, spec.spdBefore),
        decel: Math.max(0, spec.decel),
        flags: baseFlags,
      });
    case 'STOPPED':
      return Event.parse({
        ...base,
        type: 'STOPPED',
        hz: spec.hz,
        seq: spec.seq,
        ref: spec.ref,
        road: spec.road,
        spdBefore: Math.max(0, spec.spdBefore),
        decel: Math.max(0, spec.decel),
        flags: baseFlags,
      });
    case 'CRASH':
      return Event.parse({
        ...base,
        type: 'CRASH',
        hz: spec.hz,
        seq: spec.seq,
        ref: spec.ref,
        road: spec.road,
        spdBefore: spec.spdBefore === null ? null : Math.max(0, spec.spdBefore),
        decel: null,
        flags: { ...baseFlags, manual: spec.manual },
      });
    case 'RESUMED':
    case 'SOS_OK':
    case 'SOS_HELP':
      return Event.parse({
        ...base,
        type: spec.type,
        hz: spec.hz,
        seq: spec.seq,
        ref: spec.ref,
        road: spec.road,
        spdBefore: null,
        decel: null,
        flags: baseFlags,
      });
    case 'HEARTBEAT':
      return Event.parse({
        ...base,
        type: 'HEARTBEAT',
        hz: spec.hz,
        seq: spec.seq,
        ref: spec.ref,
        road: spec.road,
        spdBefore: null,
        decel: null,
        flags: baseFlags,
      });
    case 'QUEUE_JOIN':
    case 'QUEUE_POS':
      return Event.parse({
        ...base,
        type: spec.type,
        hz: null,
        seq: null,
        ref: spec.ref,
        road: spec.road,
        spdBefore: spec.spdBefore === null ? null : Math.max(0, spec.spdBefore),
        decel: spec.decel === null ? null : Math.max(0, spec.decel),
        flags: baseFlags,
      });
  }
}
