import { z } from 'zod';
import { Gh5, Lat, Lon } from './primitives';

/** Numeric road class `c` (TD 7); `ROAD_CLASSES[c]` gives the name events carry. */
export const TileWayClass = z.number().int().min(0).max(9);

/**
 * One way of a road tile (TD 7): `lnk` slip road, `o` one-way (0 two-way, 1 along the drawing
 * order, -1 against), `l` layer, `b` bridge, `t` tunnel, `ms` speed limit in km/h when mapped,
 * `n` name, `g` encoded polyline (precision 6), `nx` / `pv` the ways that continue from the end
 * and lead into the start. `ms` and `n` are null when not mapped (provisional Q45).
 */
export const TileWay = z.strictObject({
  id: z.number().int(),
  c: TileWayClass,
  lnk: z.number().int(),
  o: z.union([z.literal(-1), z.literal(0), z.literal(1)]),
  l: z.number().int(),
  b: z.number().int(),
  t: z.number().int(),
  ms: z.number().int().nonnegative().nullable(),
  n: z.string().nullable(),
  g: z.string(),
  nx: z.array(z.number().int()),
  pv: z.array(z.number().int()),
});
export type TileWay = z.infer<typeof TileWay>;

export const TileStopKind = z.enum([
  'sig',
  'stop',
  'give',
  'junc',
  'rnd',
  'toll',
  'xing',
  'bus',
  'fuel',
  'park',
]);
export type TileStopKind = z.infer<typeof TileStopKind>;

/** Expected-stop place; `w` is the nearest way (TD 7). */
export const TileStop = z.strictObject({
  k: TileStopKind,
  lat: Lat,
  lon: Lon,
  w: z.number().int(),
  src: z.enum(['osm', 'override']),
});
export type TileStop = z.infer<typeof TileStop>;

/**
 * Road tile `tiles/v1/{gh5}.json` (TD 7). Shared so the builder and every reader use one schema
 * (provisional Q37); Muhir owns the builder and may change this through a `contracts:` PR.
 */
export const RoadTile = z.strictObject({
  v: z.literal(1),
  gh5: Gh5,
  built: z.iso.datetime(),
  osm: z.iso.datetime(),
  ways: z.array(TileWay),
  stops: z.array(TileStop),
});
export type RoadTile = z.infer<typeof RoadTile>;
