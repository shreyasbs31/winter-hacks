import { Gh5, Lat, Lon, TileStopKind } from '@kohra/core/contracts';
import { z } from 'zod';

export const AreaBboxSchema = z
  .strictObject({
    name: z.string().min(1),
    minLat: Lat,
    maxLat: Lat,
    minLon: Lon,
    maxLon: Lon,
  })
  .refine((b) => b.minLat < b.maxLat && b.minLon < b.maxLon, {
    message: 'Area bbox must satisfy minLat < maxLat and minLon < maxLon',
  });
export type AreaBbox = z.infer<typeof AreaBboxSchema>;

export const AreasFileSchema = z.record(z.string().min(1), AreaBboxSchema);
export type AreasFile = z.infer<typeof AreasFileSchema>;

export const TestAreaBoxSchema = z
  .strictObject({
    id: z.string().min(1),
    name: z.string().min(1),
    minLat: Lat,
    maxLat: Lat,
    minLon: Lon,
    maxLon: Lon,
  })
  .refine((b) => b.minLat < b.maxLat && b.minLon < b.maxLon, {
    message: 'Test area bbox must satisfy minLat < maxLat and minLon < maxLon',
  });
export type TestAreaBox = z.infer<typeof TestAreaBoxSchema>;

export const TestAreasFileSchema = z.array(TestAreaBoxSchema);
export type TestAreasFile = z.infer<typeof TestAreasFileSchema>;

export const StopOverrideSchema = z.strictObject({
  k: TileStopKind,
  lat: Lat,
  lon: Lon,
  note: z.string().optional(),
});
export type StopOverride = z.infer<typeof StopOverrideSchema>;

export const StopOverridesFileSchema = z.array(StopOverrideSchema);
export type StopOverridesFile = z.infer<typeof StopOverridesFileSchema>;

export const OverpassTagsSchema = z.record(z.string(), z.string());
export type OverpassTags = z.infer<typeof OverpassTagsSchema>;

export const OverpassNodeSchema = z.object({
  type: z.literal('node'),
  id: z.number().int(),
  lat: Lat,
  lon: Lon,
  tags: OverpassTagsSchema.optional(),
});
export type OverpassNode = z.infer<typeof OverpassNodeSchema>;

export const OverpassWaySchema = z.object({
  type: z.literal('way'),
  id: z.number().int(),
  nodes: z.array(z.number().int()),
  tags: OverpassTagsSchema.optional(),
});
export type OverpassWay = z.infer<typeof OverpassWaySchema>;

export const OverpassRelationMemberSchema = z.object({
  type: z.enum(['node', 'way', 'relation']),
  ref: z.number().int(),
  role: z.string(),
});

export const OverpassRelationSchema = z.object({
  type: z.literal('relation'),
  id: z.number().int(),
  members: z.array(OverpassRelationMemberSchema),
  tags: OverpassTagsSchema.optional(),
});
export type OverpassRelation = z.infer<typeof OverpassRelationSchema>;

export const OverpassElementSchema = z.discriminatedUnion('type', [
  OverpassNodeSchema,
  OverpassWaySchema,
  OverpassRelationSchema,
]);
export type OverpassElement = z.infer<typeof OverpassElementSchema>;

export const OverpassResponseSchema = z.object({
  osm3s: z
    .object({
      timestamp_osm_base: z.string().optional(),
      copyright: z.string().optional(),
    })
    .optional(),
  elements: z.array(OverpassElementSchema),
  remark: z.string().optional(),
});
export type OverpassResponse = z.infer<typeof OverpassResponseSchema>;

export const TileIndexAreaSchema = z.strictObject({
  bbox: AreaBboxSchema,
  osm: z.iso.datetime(),
  tiles: z.array(Gh5),
});
export type TileIndexArea = z.infer<typeof TileIndexAreaSchema>;

export const TileIndexEntrySchema = z.strictObject({
  gh5: Gh5,
  ways: z.number().int().nonnegative(),
  stops: z.number().int().nonnegative(),
  bytes: z.number().int().nonnegative(),
  gzipBytes: z.number().int().nonnegative(),
  built: z.iso.datetime(),
  osm: z.iso.datetime(),
});
export type TileIndexEntry = z.infer<typeof TileIndexEntrySchema>;

export const TileIndexSchema = z.strictObject({
  v: z.literal(1),
  built: z.iso.datetime(),
  osm: z.iso.datetime(),
  attribution: z.string().min(1),
  licence: z.literal('ODbL'),
  areas: z.record(z.string().min(1), TileIndexAreaSchema),
  tiles: z.array(TileIndexEntrySchema),
});
export type TileIndex = z.infer<typeof TileIndexSchema>;
