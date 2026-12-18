import { z } from 'zod';

/** Geohash at precision 5, lowercase base32 without a, i, l, o (TD 5). */
export const Gh5 = z.string().regex(/^[0-9b-hjkmnp-z]{5}$/);
export type Gh5 = z.infer<typeof Gh5>;

/**
 * ULID-shaped id: 26 uppercase letters or digits (TD 5).
 * Not strict Crockford base32: the TD 5 TileState example (`cleared`) contains I and O (OPEN_QUESTIONS Q45).
 */
const ULID_BODY = '[0-9A-Z]{26}';

/** Hazard or marker id (TD 5). */
export const Hz = z.string().regex(new RegExp(`^${ULID_BODY}$`));
export type Hz = z.infer<typeof Hz>;

/** Cluster id `C-{hz}` (TD 5); a team marker's cluster is `C-{id}` (Q36). */
export const ClusterId = z.string().regex(new RegExp(`^C-${ULID_BODY}$`));
export type ClusterId = z.infer<typeof ClusterId>;

/** Incident id: `I-{hz}` for a crash, `P-{clusterId}` for a pileup (TD 7, TD 10.6). */
export const IncidentId = z.string().regex(new RegExp(`^(I-${ULID_BODY}|P-C-${ULID_BODY})$`));
export type IncidentId = z.infer<typeof IncidentId>;

/** P0 profiles (FR-PRF-01). Two-wheeler is P1 (FR-PRF-04) and joins this enum then. */
export const VehicleProfile = z.enum(['CAR', 'HEAVY']);
export type VehicleProfile = z.infer<typeof VehicleProfile>;

export const AlertLevel = z.enum(['AMBER', 'RED', 'RED_PLUS']);
export type AlertLevel = z.infer<typeof AlertLevel>;

export const ClusterKind = z.enum(['STOPPED', 'CRASH', 'TEAM', 'HARD_BRAKE', 'SLOW']);
export type ClusterKind = z.infer<typeof ClusterKind>;

export const ClusterState = z.enum(['ACTIVE', 'CLEARED', 'EXPIRED']);
export type ClusterState = z.infer<typeof ClusterState>;

/**
 * Road class names, indexed by the tile's numeric class `c` (TD 7):
 * `ROAD_CLASSES[way.c]` is the `cls` an event or cluster carries (TD 5 example: `motorway`).
 */
export const ROAD_CLASSES = [
  'motorway',
  'trunk',
  'primary',
  'secondary',
  'tertiary',
  'unclassified',
  'residential',
  'service',
  'living_street',
  'track',
] as const;
export const RoadClass = z.enum(ROAD_CLASSES);
export type RoadClass = z.infer<typeof RoadClass>;

/** +1 along the way's drawing order, -1 against it (TD 5). */
export const RoadDir = z.union([z.literal(1), z.literal(-1)]);
export type RoadDir = z.infer<typeof RoadDir>;

/** Degrees clockwise from north. */
export const Heading = z.number().min(0).max(360);

export const Lat = z.number().min(-90).max(90);
export const Lon = z.number().min(-180).max(180);

/** Epoch milliseconds. */
export const EpochMs = z.number().int().nonnegative();

export const LatLon = z.strictObject({ lat: Lat, lon: Lon });
export type LatLon = z.infer<typeof LatLon>;

/** Phone position with GPS accuracy in metres (TD 5 Event `pos`). */
export const Pos = z.strictObject({ lat: Lat, lon: Lon, acc: z.number().nonnegative() });
export type Pos = z.infer<typeof Pos>;

/** Matched road on an event (TD 5). `name` may be null (Q43). */
export const EventRoad = z.strictObject({
  way: z.number().int(),
  dir: RoadDir,
  cls: RoadClass,
  layer: z.number().int(),
  s: z.number(),
  name: z.string().nullable(),
});
export type EventRoad = z.infer<typeof EventRoad>;

/** Road of a TileState cluster (TD 5): no `name`, no `s`. */
export const TileRoad = z.strictObject({
  way: z.number().int(),
  dir: RoadDir,
  layer: z.number().int(),
  cls: RoadClass,
});
export type TileRoad = z.infer<typeof TileRoad>;

/** Cluster head or tail (TD 5, Q9). */
export const RoadPoint = z.strictObject({
  lat: Lat,
  lon: Lon,
  way: z.number().int(),
  dir: RoadDir,
  layer: z.number().int(),
  s: z.number(),
});
export type RoadPoint = z.infer<typeof RoadPoint>;

/** Event flags (TD 5). Strict: `manual` is accepted only on CRASH (Q43). */
export const EventFlags = z.strictObject({
  noMotion: z.boolean(),
  noMount: z.boolean(),
  gradual: z.boolean(),
  fog: z.boolean(),
  sim: z.boolean(),
  test: z.boolean(),
});
export type EventFlags = z.infer<typeof EventFlags>;

export const CrashFlags = EventFlags.extend({ manual: z.boolean() });
export type CrashFlags = z.infer<typeof CrashFlags>;

/** A cluster id, or the `hz` of a fast-path hazard (TD 5 `ref`). */
export const EventRef = z.union([ClusterId, Hz]);
export type EventRef = z.infer<typeof EventRef>;

/** Parses a JSON string (or an already-decoded value) with a contract schema. */
export function parseJsonPayload<T>(schema: z.ZodType<T>, raw: unknown): T {
  return schema.parse(typeof raw === 'string' ? JSON.parse(raw) : raw);
}
