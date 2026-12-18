import { z } from 'zod';
import { StageName } from './stage';
import {
  AlertLevel,
  ClusterId,
  ClusterKind,
  EpochMs,
  Gh5,
  Heading,
  Hz,
  LatLon,
  TileRoad,
} from './primitives';

/** EventBridge `source` of every domain event (TD 10.6). */
export const HAZARD_EVENT_SOURCE = 'kohra.hazard';

/** The `kohra-bus` bus of a stage; every resource name carries the stage suffix (TD 15.2). */
export function domainEventBusName(stage: string): string {
  return `kohra-bus-${StageName.parse(stage)}`;
}

/** Detail fields shared by every domain event; no device id ever (TD 10.6). */
const base = {
  v: z.literal(1),
  clusterId: ClusterId,
  home: Gh5,
  at: EpochMs,
};

/** `pos` is the cluster head; `road.name` may be null (Q43). */
export const DomainClusterOpened = z.strictObject({
  ...base,
  kind: ClusterKind,
  lvl: AlertLevel,
  pos: LatLon,
  road: TileRoad.extend({ name: z.string().nullable() }),
  fog: z.boolean(),
});

export const DomainClusterEnded = z.strictObject({
  ...base,
  reason: z.enum(['CLEARED', 'EXPIRED']),
});

/** `hdg` is the direction of travel in degrees (shown as `dir` in IncidentChange). */
export const DomainCrashReported = z.strictObject({
  ...base,
  hz: Hz,
  pos: LatLon,
  roadName: z.string().nullable(),
  hdg: Heading,
});

export const DomainCrashConfirmed = z.strictObject({
  ...base,
  hz: Hz,
  reason: z.enum(['SOS_HELP', 'SECOND_DEVICE']),
});

export const DomainCrashCancelled = z.strictObject({
  ...base,
  hz: Hz,
});

/** `pos` is the cluster head; `qlen` in metres. */
export const DomainPileupForming = z.strictObject({
  ...base,
  pos: LatLon,
  roadName: z.string().nullable(),
  hdg: Heading,
  members: z.number().int().nonnegative(),
  qlen: z.number().nonnegative(),
});

/** Detail schema per detail-type (TD 10.6). */
export const DOMAIN_EVENT_DETAILS = {
  ClusterOpened: DomainClusterOpened,
  ClusterEnded: DomainClusterEnded,
  CrashReported: DomainCrashReported,
  CrashConfirmed: DomainCrashConfirmed,
  CrashCancelled: DomainCrashCancelled,
  PileupForming: DomainPileupForming,
} as const;

export type DomainEventName = keyof typeof DOMAIN_EVENT_DETAILS;
export type DomainEventDetail<N extends DomainEventName> = z.infer<
  (typeof DOMAIN_EVENT_DETAILS)[N]
>;

export const DOMAIN_EVENT_NAMES = Object.keys(DOMAIN_EVENT_DETAILS) as DomainEventName[];

export function parseDomainEventDetail<N extends DomainEventName>(
  name: N,
  detail: unknown,
): DomainEventDetail<N> {
  return DOMAIN_EVENT_DETAILS[name].parse(detail) as DomainEventDetail<N>;
}

/** One `PutEvents` entry (what the Hazard Service and `tools/sample-domain-events` send). */
export interface DomainPutEventsEntry {
  Source: typeof HAZARD_EVENT_SOURCE;
  DetailType: DomainEventName;
  Detail: string;
  EventBusName: string;
}

export function toPutEventsEntry<N extends DomainEventName>(
  stage: string,
  name: N,
  detail: DomainEventDetail<N>,
): DomainPutEventsEntry {
  return {
    Source: HAZARD_EVENT_SOURCE,
    DetailType: name,
    Detail: JSON.stringify(parseDomainEventDetail(name, detail)),
    EventBusName: domainEventBusName(stage),
  };
}

const delivered = <N extends DomainEventName>(name: N) =>
  z.object({
    source: z.literal(HAZARD_EVENT_SOURCE),
    'detail-type': z.literal(name),
    detail: DOMAIN_EVENT_DETAILS[name],
  });

/**
 * A domain event as an EventBridge rule target (the Incident Service Lambda) receives it.
 * Envelope fields EventBridge adds (`id`, `time`, `account`, ...) are allowed and stripped.
 */
export const HazardDomainEvent = z.discriminatedUnion('detail-type', [
  delivered('ClusterOpened'),
  delivered('ClusterEnded'),
  delivered('CrashReported'),
  delivered('CrashConfirmed'),
  delivered('CrashCancelled'),
  delivered('PileupForming'),
]);
export type HazardDomainEvent = z.infer<typeof HazardDomainEvent>;
