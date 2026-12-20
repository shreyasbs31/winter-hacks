import type { AckWithDid, EventWithDid, ResponderEventWithSts } from '@kohra/core/contracts';
import type { Cluster } from '@kohra/core/cluster';

/** Stage switches the validator needs (TD 10.5). They come from the stage file, not from code. */
export interface StageFlags {
  readonly testAreas: boolean;
  readonly simulation: boolean;
}

export interface RecentHz {
  readonly hz: string;
  readonly t: number;
}

/** `kohra-devices` row: hazard ids this device started inside `rate.windowS`. */
export interface DeviceState {
  readonly recentHz: readonly RecentHz[];
  readonly ver: number;
}

/**
 * `META` for one home tile. `published` is the hash of the last TileState body we successfully
 * retained (clusters and cleared, not `seq`). It is internal, like `sent` (Q24).
 */
export interface TileMeta {
  readonly seq: number;
  readonly lastPublishedAt: number | null;
  readonly stored: boolean;
  readonly published: string | null;
}

/** One cluster row plus the bookkeeping Dynamo keeps and TileState does not. */
export interface StoredCluster {
  readonly ver: number;
  readonly sent: readonly string[];
  readonly cluster: Cluster;
}

export interface TileStore {
  readonly clusters: readonly StoredCluster[];
  readonly meta: TileMeta;
}

export type Accepted =
  | { readonly kind: 'phone'; readonly event: EventWithDid }
  | { readonly kind: 'ack'; readonly ack: AckWithDid }
  | { readonly kind: 'team'; readonly event: ResponderEventWithSts };

export interface DecodedRecord {
  readonly home: string | null;
  readonly accepted: Accepted | null;
  readonly drop: 'invalid' | 'late' | null;
}

export interface RawRecord {
  readonly json: string;
  readonly partitionKey: string;
}

export type MetricName =
  | 'InvalidEvent'
  | 'LateEventDropped'
  | 'RateLimited'
  | 'EventsIn'
  | 'AlertLatencyMs'
  | 'LeadTimeS'
  | 'StatePublishLagMs'
  | 'ClustersActive'
  | 'PileupsForming';

export interface MetricPoint {
  readonly name: MetricName;
  readonly value: number;
  readonly dimensions?: Readonly<Record<string, string>>;
}

export interface PlannedPublish {
  readonly topic: string;
  readonly payload: string;
  readonly retain: boolean;
  readonly qos: 0 | 1;
}

export function emptyMeta(): TileMeta {
  return { seq: 0, lastPublishedAt: null, stored: false, published: null };
}

export function emptyTile(): TileStore {
  return { clusters: [], meta: emptyMeta() };
}

export function stsOf(accepted: Accepted): number {
  if (accepted.kind === 'phone') return accepted.event.sts;
  if (accepted.kind === 'ack') return accepted.ack.sts;
  return accepted.event.sts;
}

export function tOf(accepted: Accepted): number {
  if (accepted.kind === 'phone') return accepted.event.t;
  if (accepted.kind === 'ack') return accepted.ack.et;
  return accepted.event.t;
}
