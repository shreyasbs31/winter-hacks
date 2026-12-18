import { z } from 'zod';
import { ClusterId, EpochMs, Heading, IncidentId, LatLon } from './primitives';

export const IncidentKind = z.enum(['CRASH', 'PILEUP']);
export type IncidentKind = z.infer<typeof IncidentKind>;

/** P0 statuses; ACKNOWLEDGED joins in P1 (TD 5). */
export const IncidentStatus = z.enum(['UNCONFIRMED', 'CONFIRMED', 'CANCELLED', 'RESOLVED']);
export type IncidentStatus = z.infer<typeof IncidentStatus>;

export const IncidentSos = z.enum(['NONE', 'PROMPTED', 'HELP', 'OK']);
export type IncidentSos = z.infer<typeof IncidentSos>;

/**
 * On `ops/incidents` (TD 5). `dir` is the direction of travel in degrees, from the domain
 * event's `hdg` (TD 10.6). `roadName` is null when the crash had no matched road or the way
 * has no name (Q43).
 */
export const IncidentChange = z.strictObject({
  v: z.literal(1),
  id: IncidentId,
  kind: IncidentKind,
  status: IncidentStatus,
  pos: LatLon,
  roadName: z.string().nullable(),
  dir: Heading,
  clusterId: ClusterId,
  members: z.number().int().nonnegative(),
  qlen: z.number().nonnegative(),
  sos: IncidentSos,
  updated: EpochMs,
});
export type IncidentChange = z.infer<typeof IncidentChange>;
