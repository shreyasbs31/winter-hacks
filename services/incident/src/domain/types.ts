import type {
  ClusterId,
  DomainEventName,
  Gh5,
  IncidentId,
  IncidentKind,
  IncidentSos,
  IncidentStatus,
  LatLon,
} from '@kohra/core/contracts';

export const INCIDENT_TTL_DAYS = 90;
export const INCIDENT_TTL_SECONDS = INCIDENT_TTL_DAYS * 24 * 60 * 60;

export function computeIncidentTtlSeconds(updatedMs: number): number {
  return Math.floor(updatedMs / 1000) + INCIDENT_TTL_SECONDS;
}

export function incidentPk(id: IncidentId): string {
  return `INC#${id}`;
}

export function incidentStatusPk(status: IncidentStatus): string {
  return `STATUS#${status}`;
}

export function clusterEndedPk(clusterId: string): string {
  return `ENDED#${clusterId}`;
}

/** Consistent cluster-to-incident index on the base table (GSI reads are eventual). */
export function clusterLinkPk(clusterId: string): string {
  return `CLINK#${clusterId}`;
}

export interface BBox {
  readonly minLon: number;
  readonly minLat: number;
  readonly maxLon: number;
  readonly maxLat: number;
}

export interface IncidentTimelineEntry {
  readonly at: number;
  readonly status: IncidentStatus;
  readonly sos: IncidentSos;
  readonly event: DomainEventName;
  readonly reason?: string;
}

export interface IncidentRecord {
  readonly id: IncidentId;
  readonly kind: IncidentKind;
  readonly status: IncidentStatus;
  readonly pos: LatLon;
  readonly roadName: string | null;
  readonly dir: number;
  readonly clusterId: ClusterId;
  readonly home: Gh5;
  readonly members: number;
  readonly qlen: number;
  readonly sos: IncidentSos;
  readonly timeline: readonly IncidentTimelineEntry[];
  readonly created: number;
  readonly updated: number;
  readonly ttl: number;
  readonly publishPending?: true;
}

export type IncidentSummary = Omit<IncidentRecord, 'timeline' | 'ttl' | 'publishPending'>;
export type IncidentDetail = Omit<IncidentRecord, 'ttl' | 'publishPending'>;

export function toIncidentSummary(record: IncidentRecord): IncidentSummary {
  return {
    id: record.id,
    kind: record.kind,
    status: record.status,
    pos: record.pos,
    roadName: record.roadName,
    dir: record.dir,
    clusterId: record.clusterId,
    home: record.home,
    members: record.members,
    qlen: record.qlen,
    sos: record.sos,
    created: record.created,
    updated: record.updated,
  };
}

export function toIncidentDetail(record: IncidentRecord): IncidentDetail {
  return {
    ...toIncidentSummary(record),
    timeline: record.timeline,
  };
}

export type IncidentCountsByStatus = Record<IncidentStatus, number>;

export function emptyIncidentCounts(): IncidentCountsByStatus {
  return {
    UNCONFIRMED: 0,
    CONFIRMED: 0,
    CANCELLED: 0,
    RESOLVED: 0,
  };
}

export interface MetricsWindow {
  readonly label: string;
  readonly seconds: number;
}

export interface MetricsSnapshot {
  readonly window: string;
  readonly latencyP50: number | null;
  readonly latencyP95: number | null;
  readonly acks: number;
  readonly clusters: number;
  readonly incidents: IncidentCountsByStatus;
}
