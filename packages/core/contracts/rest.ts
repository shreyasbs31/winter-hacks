import { z } from 'zod';
import { ClusterChange } from './cluster-change';
import { ClusterId, EpochMs, Gh5, IncidentId, LatLon } from './primitives';
import { IncidentKind, IncidentSos, IncidentStatus } from './incident-change';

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

/** `GET /api/v1/clusters?bbox=` (TD 6). */
export const ClustersResponse = z.strictObject({
  clusters: z.array(ClusterChange),
});
export type ClustersResponse = z.infer<typeof ClustersResponse>;

export const IncidentSummary = z.strictObject({
  id: IncidentId,
  kind: IncidentKind,
  status: IncidentStatus,
  pos: LatLon,
  roadName: z.string().nullable(),
  dir: z.number(),
  clusterId: ClusterId,
  home: Gh5,
  members: z.number().int().nonnegative(),
  qlen: z.number().nonnegative(),
  sos: IncidentSos,
  created: EpochMs,
  updated: EpochMs,
});
export type IncidentSummary = z.infer<typeof IncidentSummary>;

export const IncidentTimelineEntry = z.strictObject({
  at: EpochMs,
  status: IncidentStatus,
  sos: IncidentSos,
  event: z.enum([
    'ClusterOpened',
    'ClusterEnded',
    'CrashReported',
    'CrashConfirmed',
    'CrashCancelled',
    'PileupForming',
  ]),
  reason: z.string().optional(),
});
export type IncidentTimelineEntry = z.infer<typeof IncidentTimelineEntry>;

export const IncidentDetail = IncidentSummary.extend({
  timeline: z.array(IncidentTimelineEntry),
});
export type IncidentDetail = z.infer<typeof IncidentDetail>;

/** `GET /api/v1/incidents` (TD 6). */
export const IncidentsResponse = z.strictObject({
  incidents: z.array(IncidentSummary),
  next: z.string().nullable(),
});
export type IncidentsResponse = z.infer<typeof IncidentsResponse>;

export const IncidentCountsByStatus = z.strictObject({
  UNCONFIRMED: z.number().int().nonnegative(),
  CONFIRMED: z.number().int().nonnegative(),
  CANCELLED: z.number().int().nonnegative(),
  RESOLVED: z.number().int().nonnegative(),
});
export type IncidentCountsByStatus = z.infer<typeof IncidentCountsByStatus>;

/** `GET /api/v1/metrics?window=15m` (TD 6). */
export const MetricsResponse = z.strictObject({
  window: z.string().min(1),
  latencyP50: z.number().nullable(),
  latencyP95: z.number().nullable(),
  acks: z.number().int().nonnegative(),
  clusters: z.number().int().nonnegative(),
  incidents: IncidentCountsByStatus,
});
export type MetricsResponse = z.infer<typeof MetricsResponse>;

/** `POST /api/v1/iot/attach` body (TD 6). */
export const AttachRequest = z.strictObject({
  identityId: z.string().min(1),
});
export type AttachRequest = z.infer<typeof AttachRequest>;
