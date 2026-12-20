import { gzipSync } from 'node:zlib';
import {
  Gh5,
  ROAD_CLASSES,
  RoadTile,
  type TileStop,
  type TileStopKind,
  type TileWay,
} from '@kohra/core/contracts';
import { decodePolyline6, encodePolyline6 } from './polyline';
import ngeohash from 'ngeohash';
import {
  encodeGh5,
  pointToPolylineDistM,
  polylineGeohashes,
  simplifyPolyline,
  type LatLonCoord,
} from './geo';
import { formatPrettierJson } from './json-format';
import {
  classifyHighway,
  classifyStopArea,
  classifyStopNode,
  isRoundaboutWay,
  parseBridgeFlag,
  parseLayer,
  parseMaxspeedKmh,
  parseOneway,
  parseRoadName,
  parseTunnelFlag,
} from './osm-tags';
import type {
  OverpassNode,
  OverpassRelation,
  OverpassResponse,
  OverpassWay,
  StopOverride,
} from './schemas';

export const MAX_TILE_GZIP_BYTES = 512 * 1024;
export const OSM_ATTRIBUTION = '© OpenStreetMap contributors (ODbL)';
const SIMPLIFY_TOLERANCES_M: readonly number[] = [0, 1.5, 3, 6, 10, 16, 24];
/** FR-CTX-04 already treats a stop on these roads as expected, so their junction markers are redundant. */
const EXPECTED_STOP_CLASS_NAMES: ReadonlySet<string> = new Set([
  'residential',
  'service',
  'living_street',
  'track',
]);

const SPLIT_ID_BASE = 100_000_000_000;
const SPLIT_ID_STRIDE = 10_000;
const FALLBACK_ID_BASE = 200_000_000_000;
const MAX_NODE_STOP_SNAP_M = 150;
const MAX_POI_STOP_SNAP_M = 250;
const MAX_OVERRIDE_SNAP_M = 250;

export interface CompileOptions {
  readonly overrides?: readonly StopOverride[];
  readonly allowedTiles?: ReadonlySet<Gh5>;
  readonly builtIso?: string;
  readonly fallbackOsmIso?: string;
  readonly maxGzipBytes?: number;
}

export interface CompiledTileArtifact {
  readonly gh5: Gh5;
  readonly tile: RoadTile;
  readonly json: string;
  readonly bytes: number;
  readonly gzipBytes: number;
}

export interface CompileResult {
  readonly tiles: ReadonlyMap<Gh5, CompiledTileArtifact>;
  readonly osmIso: string;
  readonly builtIso: string;
  readonly attribution: string;
}

interface DrivableWayDraft {
  readonly way: OverpassWay;
  readonly nodeIds: readonly number[];
  readonly cls: TileWay['c'];
  readonly lnk: 0 | 1;
  readonly o: -1 | 0 | 1;
  readonly l: number;
  readonly b: 0 | 1;
  readonly t: 0 | 1;
  readonly ms: number | null;
  readonly n: string | null;
  readonly isRoundabout: boolean;
}

interface SegmentDraft {
  readonly id: number;
  readonly startNode: number;
  readonly endNode: number;
  readonly nodeIds: readonly number[];
  readonly coords: readonly LatLonCoord[];
  readonly cls: TileWay['c'];
  readonly lnk: 0 | 1;
  readonly o: -1 | 0 | 1;
  readonly l: number;
  readonly b: 0 | 1;
  readonly t: 0 | 1;
  readonly ms: number | null;
  readonly n: string | null;
  readonly isRoundabout: boolean;
  readonly geohashes: readonly Gh5[];
}

interface MergedOsm {
  readonly nodesById: Map<number, OverpassNode>;
  readonly waysById: Map<number, OverpassWay>;
  readonly relationsById: Map<number, OverpassRelation>;
  readonly osmIso: string;
}

function normalizeIso(raw: string | undefined, fallback: string): string {
  if (!raw) return fallback;
  const parsed = Date.parse(raw);
  if (!Number.isFinite(parsed)) return fallback;
  return new Date(parsed).toISOString();
}

function mergeOsmInputs(inputs: readonly OverpassResponse[], fallbackOsmIso: string): MergedOsm {
  const nodesById = new Map<number, OverpassNode>();
  const waysById = new Map<number, OverpassWay>();
  const relationsById = new Map<number, OverpassRelation>();
  let latestOsmMs = -1;

  for (const input of inputs) {
    const rawTs = input.osm3s?.timestamp_osm_base;
    if (rawTs) {
      const ms = Date.parse(rawTs);
      if (Number.isFinite(ms) && ms > latestOsmMs) {
        latestOsmMs = ms;
      }
    }

    for (const element of input.elements) {
      switch (element.type) {
        case 'node':
          nodesById.set(element.id, element);
          break;
        case 'way':
          waysById.set(element.id, element);
          break;
        case 'relation':
          relationsById.set(element.id, element);
          break;
        default: {
          const _exhaustive: never = element;
          void _exhaustive;
        }
      }
    }
  }

  const osmIso =
    latestOsmMs >= 0
      ? new Date(latestOsmMs).toISOString()
      : normalizeIso(undefined, fallbackOsmIso);

  return { nodesById, waysById, relationsById, osmIso };
}

function dedupeConsecutiveIds(ids: readonly number[]): number[] {
  const out: number[] = [];
  for (const id of ids) {
    if (out[out.length - 1] !== id) {
      out.push(id);
    }
  }
  return out;
}

function extractDrivableWays(
  waysById: ReadonlyMap<number, OverpassWay>,
  nodesById: ReadonlyMap<number, OverpassNode>,
): DrivableWayDraft[] {
  const drafts: DrivableWayDraft[] = [];
  const sortedWays = [...waysById.values()].sort((a, b) => a.id - b.id);

  for (const way of sortedWays) {
    const clsInfo = classifyHighway(way.tags);
    if (!clsInfo) continue;

    const existingNodes = way.nodes.filter((nid) => nodesById.has(nid));
    const nodeIds = dedupeConsecutiveIds(existingNodes);
    if (nodeIds.length < 2) continue;

    drafts.push({
      way,
      nodeIds,
      cls: clsInfo.c,
      lnk: clsInfo.lnk,
      o: parseOneway(way.tags),
      l: parseLayer(way.tags),
      b: parseBridgeFlag(way.tags),
      t: parseTunnelFlag(way.tags),
      ms: parseMaxspeedKmh(way.tags),
      n: parseRoadName(way.tags),
      isRoundabout: isRoundaboutWay(way.tags),
    });
  }

  return drafts;
}

function countJunctionNodeTouches(drafts: readonly DrivableWayDraft[]): Map<number, number> {
  const counts = new Map<number, number>();
  for (const draft of drafts) {
    const len = draft.nodeIds.length;
    const isClosed = len >= 3 && draft.nodeIds[0] === draft.nodeIds[len - 1];
    const limit = isClosed ? len - 1 : len;
    for (let i = 0; i < limit; i += 1) {
      const nid = draft.nodeIds[i];
      if (nid === undefined) continue;
      counts.set(nid, (counts.get(nid) ?? 0) + 1);
    }
  }
  return counts;
}

function splitSingleWay(
  draft: DrivableWayDraft,
  nodeTouches: ReadonlyMap<number, number>,
): number[][] {
  const ids = draft.nodeIds;
  const splitIndices: number[] = [0];

  for (let i = 1; i + 1 < ids.length; i += 1) {
    const nid = ids[i];
    if (nid !== undefined && (nodeTouches.get(nid) ?? 0) >= 2) {
      splitIndices.push(i);
    }
  }

  if (splitIndices.length === 1 && ids.length >= 4 && ids[0] === ids[ids.length - 1]) {
    splitIndices.push(Math.floor((ids.length - 1) / 2));
  }

  splitIndices.push(ids.length - 1);

  const slices: number[][] = [];
  for (let k = 0; k + 1 < splitIndices.length; k += 1) {
    const start = splitIndices[k];
    const end = splitIndices[k + 1];
    if (start === undefined || end === undefined || end <= start) continue;
    const slice = ids.slice(start, end + 1);
    if (slice.length >= 2) {
      slices.push(slice);
    }
  }
  return slices;
}

function splitAllWays(
  drafts: readonly DrivableWayDraft[],
  nodesById: ReadonlyMap<number, OverpassNode>,
): SegmentDraft[] {
  const nodeTouches = countJunctionNodeTouches(drafts);
  const usedIds = new Set<number>(drafts.map((d) => d.way.id));
  let fallbackCounter = FALLBACK_ID_BASE;
  const segments: SegmentDraft[] = [];

  const nextSegmentId = (osmWayId: number, partIndex: number): number => {
    if (partIndex === 0) return osmWayId;
    let candidate = SPLIT_ID_BASE + osmWayId * SPLIT_ID_STRIDE + partIndex;
    if (!Number.isSafeInteger(candidate) || usedIds.has(candidate)) {
      while (usedIds.has(fallbackCounter)) {
        fallbackCounter += 1;
      }
      candidate = fallbackCounter;
      fallbackCounter += 1;
    }
    usedIds.add(candidate);
    return candidate;
  };

  for (const draft of drafts) {
    const slices = splitSingleWay(draft, nodeTouches);
    for (let partIndex = 0; partIndex < slices.length; partIndex += 1) {
      const slice = slices[partIndex];
      if (!slice || slice.length < 2) continue;

      const startNode = slice[0];
      const endNode = slice[slice.length - 1];
      if (startNode === undefined || endNode === undefined) continue;

      const coords: LatLonCoord[] = [];
      for (const nid of slice) {
        const node = nodesById.get(nid);
        if (node) coords.push([node.lat, node.lon]);
      }
      if (coords.length < 2) continue;

      const geohashes = polylineGeohashes(coords);
      segments.push({
        id: nextSegmentId(draft.way.id, partIndex),
        startNode,
        endNode,
        nodeIds: slice,
        coords,
        cls: draft.cls,
        lnk: draft.lnk,
        o: draft.o,
        l: draft.l,
        b: draft.b,
        t: draft.t,
        ms: draft.ms,
        n: draft.n,
        isRoundabout: draft.isRoundabout,
        geohashes,
      });
    }
  }

  return segments;
}

function appendToBucket<K, V>(map: Map<K, V[]>, key: K, value: V): void {
  const existing = map.get(key);
  if (existing) {
    existing.push(value);
  } else {
    map.set(key, [value]);
  }
}

function compareSegmentsForSnap(a: SegmentDraft, b: SegmentDraft): number {
  if (a.cls !== b.cls) return a.cls - b.cls;
  if (a.lnk !== b.lnk) return a.lnk - b.lnk;
  return a.id - b.id;
}

function findNearestSegment(
  lat: number,
  lon: number,
  gh5: Gh5,
  segmentsByGh5: ReadonlyMap<Gh5, readonly SegmentDraft[]>,
  allSegments: readonly SegmentDraft[],
  maxDistM: number,
): SegmentDraft | null {
  const neighborCodes = new Set<string>([gh5, ...ngeohash.neighbors(gh5)]);
  const candidates: SegmentDraft[] = [];
  const seen = new Set<number>();

  for (const code of neighborCodes) {
    const parsed = Gh5.safeParse(code);
    if (!parsed.success) continue;
    for (const seg of segmentsByGh5.get(parsed.data) ?? []) {
      if (!seen.has(seg.id)) {
        seen.add(seg.id);
        candidates.push(seg);
      }
    }
  }

  const pool = candidates.length > 0 ? candidates : allSegments;
  let best: SegmentDraft | null = null;
  let bestDist = Number.POSITIVE_INFINITY;

  for (const seg of pool) {
    const dist = pointToPolylineDistM(lat, lon, seg.coords);
    if (dist > maxDistM) continue;
    if (
      !best ||
      dist < bestDist - 0.5 ||
      (Math.abs(dist - bestDist) <= 0.5 && compareSegmentsForSnap(seg, best) < 0)
    ) {
      best = seg;
      bestDist = dist;
    }
  }

  return best;
}

function computeCentroid(coords: readonly LatLonCoord[]): LatLonCoord | null {
  if (coords.length === 0) return null;
  let sumLat = 0;
  let sumLon = 0;
  for (const [lat, lon] of coords) {
    sumLat += lat;
    sumLon += lon;
  }
  return [sumLat / coords.length, sumLon / coords.length];
}

function stopSnapLimit(kind: TileStopKind): number {
  return kind === 'fuel' || kind === 'park' || kind === 'bus'
    ? MAX_POI_STOP_SNAP_M
    : MAX_NODE_STOP_SNAP_M;
}

/** Compiles one or more parsed Overpass responses into validated `RoadTile` artifacts. */
export function compileOsmToTiles(
  inputs: readonly OverpassResponse[],
  options: CompileOptions = {},
): CompileResult {
  const builtIso = normalizeIso(options.builtIso, new Date().toISOString());
  const fallbackOsmIso = options.fallbackOsmIso ?? builtIso;
  const maxGzipBytes = options.maxGzipBytes ?? MAX_TILE_GZIP_BYTES;

  const { nodesById, waysById, relationsById, osmIso } = mergeOsmInputs(inputs, fallbackOsmIso);
  const drafts = extractDrivableWays(waysById, nodesById);
  const segments = splitAllWays(drafts, nodesById);

  const endpointSegments = new Map<number, SegmentDraft[]>();
  const allNodeSegments = new Map<number, SegmentDraft[]>();
  const segmentsByGh5 = new Map<Gh5, SegmentDraft[]>();

  for (const seg of segments) {
    appendToBucket(endpointSegments, seg.startNode, seg);
    if (seg.endNode !== seg.startNode) {
      appendToBucket(endpointSegments, seg.endNode, seg);
    }

    const seenWayNodes = new Set<number>();
    for (const nid of seg.nodeIds) {
      if (!seenWayNodes.has(nid)) {
        seenWayNodes.add(nid);
        appendToBucket(allNodeSegments, nid, seg);
      }
    }

    for (const gh5 of seg.geohashes) {
      if (options.allowedTiles && !options.allowedTiles.has(gh5)) continue;
      appendToBucket(segmentsByGh5, gh5, seg);
    }
  }

  const waysByTile = new Map<Gh5, TileWay[]>();
  for (const seg of segments) {
    const endLinked = endpointSegments.get(seg.endNode) ?? [];
    const startLinked = endpointSegments.get(seg.startNode) ?? [];

    const nx = [...new Set(endLinked.map((s) => s.id).filter((id) => id !== seg.id))].sort(
      (a, b) => a - b,
    );
    const pv = [...new Set(startLinked.map((s) => s.id).filter((id) => id !== seg.id))].sort(
      (a, b) => a - b,
    );

    const g = encodePolyline6(seg.coords);

    const tileWay: TileWay = {
      id: seg.id,
      c: seg.cls,
      lnk: seg.lnk,
      o: seg.o,
      l: seg.l,
      b: seg.b,
      t: seg.t,
      ms: seg.ms,
      n: seg.n,
      g,
      nx,
      pv,
    };

    for (const gh5 of seg.geohashes) {
      if (options.allowedTiles && !options.allowedTiles.has(gh5)) continue;
      appendToBucket(waysByTile, gh5, tileWay);
    }
  }

  const stopsByTile = new Map<Gh5, TileStop[]>();
  const addStop = (gh5: Gh5, stop: TileStop): void => {
    if (options.allowedTiles && !options.allowedTiles.has(gh5)) return;
    if (!waysByTile.has(gh5)) return;
    appendToBucket(stopsByTile, gh5, stop);
  };

  for (const node of nodesById.values()) {
    const kind = classifyStopNode(node.tags);
    if (!kind) continue;
    const gh5 = encodeGh5(node.lat, node.lon);
    if (options.allowedTiles && !options.allowedTiles.has(gh5)) continue;

    const onWaySegs = allNodeSegments.get(node.id);
    const snapped =
      onWaySegs && onWaySegs.length > 0
        ? ([...onWaySegs].sort(compareSegmentsForSnap)[0] ?? null)
        : findNearestSegment(node.lat, node.lon, gh5, segmentsByGh5, segments, stopSnapLimit(kind));
    if (!snapped) continue;
    addStop(gh5, { k: kind, lat: node.lat, lon: node.lon, w: snapped.id, src: 'osm' });
  }

  for (const seg of segments) {
    if (!seg.isRoundabout || seg.coords.length < 2) continue;
    const mid = seg.coords[Math.floor(seg.coords.length / 2)];
    if (!mid) continue;
    const gh5 = encodeGh5(mid[0], mid[1]);
    addStop(gh5, { k: 'rnd', lat: mid[0], lon: mid[1], w: seg.id, src: 'osm' });
  }

  for (const way of waysById.values()) {
    const kind = classifyStopArea(way.tags);
    if (!kind) continue;
    const coords: LatLonCoord[] = [];
    for (const nid of way.nodes) {
      const node = nodesById.get(nid);
      if (node) coords.push([node.lat, node.lon]);
    }
    const centroid = computeCentroid(coords);
    if (!centroid) continue;
    const gh5 = encodeGh5(centroid[0], centroid[1]);
    if (options.allowedTiles && !options.allowedTiles.has(gh5)) continue;
    const snapped = findNearestSegment(
      centroid[0],
      centroid[1],
      gh5,
      segmentsByGh5,
      segments,
      stopSnapLimit(kind),
    );
    if (!snapped) continue;
    addStop(gh5, { k: kind, lat: centroid[0], lon: centroid[1], w: snapped.id, src: 'osm' });
  }

  for (const rel of relationsById.values()) {
    const kind = classifyStopArea(rel.tags);
    if (!kind) continue;
    const coords: LatLonCoord[] = [];
    for (const member of rel.members) {
      if (member.type === 'node') {
        const node = nodesById.get(member.ref);
        if (node) coords.push([node.lat, node.lon]);
      } else if (member.type === 'way') {
        const way = waysById.get(member.ref);
        if (way) {
          for (const nid of way.nodes) {
            const node = nodesById.get(nid);
            if (node) coords.push([node.lat, node.lon]);
          }
        }
      }
    }
    const centroid = computeCentroid(coords);
    if (!centroid) continue;
    const gh5 = encodeGh5(centroid[0], centroid[1]);
    if (options.allowedTiles && !options.allowedTiles.has(gh5)) continue;
    const snapped = findNearestSegment(
      centroid[0],
      centroid[1],
      gh5,
      segmentsByGh5,
      segments,
      stopSnapLimit(kind),
    );
    if (!snapped) continue;
    addStop(gh5, { k: kind, lat: centroid[0], lon: centroid[1], w: snapped.id, src: 'osm' });
  }

  for (const [nid, incident] of endpointSegments.entries()) {
    if (incident.length < 3) continue;
    if (incident.some((seg) => seg.isRoundabout)) continue;
    const node = nodesById.get(nid);
    if (!node) continue;
    const sorted = [...incident].sort(compareSegmentsForSnap);
    const best = sorted[0];
    if (!best) continue;
    const gh5 = encodeGh5(node.lat, node.lon);
    addStop(gh5, { k: 'junc', lat: node.lat, lon: node.lon, w: best.id, src: 'osm' });
  }

  for (const override of options.overrides ?? []) {
    const gh5 = encodeGh5(override.lat, override.lon);
    if (options.allowedTiles && !options.allowedTiles.has(gh5)) continue;
    const snapped = findNearestSegment(
      override.lat,
      override.lon,
      gh5,
      segmentsByGh5,
      segments,
      MAX_OVERRIDE_SNAP_M,
    );
    if (!snapped) {
      throw new Error(
        `Stop override (${override.k} at ${override.lat}, ${override.lon} in ${gh5}) has no road within ${MAX_OVERRIDE_SNAP_M} m`,
      );
    }
    addStop(gh5, {
      k: override.k,
      lat: override.lat,
      lon: override.lon,
      w: snapped.id,
      src: 'override',
    });
  }

  const artifacts = new Map<Gh5, CompiledTileArtifact>();
  const tileKeys = [...waysByTile.keys()].sort();

  for (const gh5 of tileKeys) {
    const ways = [...(waysByTile.get(gh5) ?? [])].sort((a, b) => a.id - b.id);
    const rawStops = stopsByTile.get(gh5) ?? [];
    const seenStopKeys = new Set<string>();
    const stops: TileStop[] = [];
    for (const stop of rawStops) {
      const lat = Number(stop.lat.toFixed(6));
      const lon = Number(stop.lon.toFixed(6));
      const key = `${stop.k}:${stop.w}:${stop.src}:${lat.toFixed(6)}:${lon.toFixed(6)}`;
      if (!seenStopKeys.has(key)) {
        seenStopKeys.add(key);
        stops.push({ ...stop, lat, lon });
      }
    }
    stops.sort((a, b) => {
      if (a.k !== b.k) return a.k.localeCompare(b.k);
      if (a.w !== b.w) return a.w - b.w;
      if (a.src !== b.src) return a.src.localeCompare(b.src);
      if (a.lat !== b.lat) return a.lat - b.lat;
      return a.lon - b.lon;
    });

    const encoded = encodeTileWithinBudget({
      gh5,
      builtIso,
      osmIso,
      ways,
      stops,
      maxGzipBytes,
    });
    artifacts.set(gh5, encoded);
  }

  return {
    tiles: artifacts,
    osmIso,
    builtIso,
    attribution: OSM_ATTRIBUTION,
  };
}

function waysWithSimplifiedGeometry(ways: readonly TileWay[], toleranceM: number): TileWay[] {
  if (toleranceM <= 0) return [...ways];
  return ways.map((way) => {
    const coords = decodePolyline6(way.g);
    const simplified = simplifyPolyline(coords, toleranceM);
    if (simplified.length < 2) return way;
    return { ...way, g: encodePolyline6(simplified) };
  });
}

function isExpectedStopRoadClass(cls: number): boolean {
  const name = ROAD_CLASSES[cls];
  return name !== undefined && EXPECTED_STOP_CLASS_NAMES.has(name);
}

/** Drop junction markers on roads FR-CTX-04 already treats as expected-stop roads. */
function stopsWithoutRedundantJunctions(
  ways: readonly TileWay[],
  stops: readonly TileStop[],
): TileStop[] {
  const classByWay = new Map<number, number>();
  for (const way of ways) {
    classByWay.set(way.id, way.c);
  }
  return stops.filter((stop) => {
    if (stop.k !== 'junc') return true;
    const cls = classByWay.get(stop.w);
    return cls === undefined || !isExpectedStopRoadClass(cls);
  });
}

function tryEncodeTile(input: {
  readonly gh5: Gh5;
  readonly builtIso: string;
  readonly osmIso: string;
  readonly ways: readonly TileWay[];
  readonly stops: readonly TileStop[];
  readonly maxGzipBytes: number;
}): { readonly artifact: CompiledTileArtifact | null; readonly lastGzip: number } {
  let lastGzip = 0;
  for (const toleranceM of SIMPLIFY_TOLERANCES_M) {
    const tile = RoadTile.parse({
      v: 1,
      gh5: input.gh5,
      built: input.builtIso,
      osm: input.osmIso,
      ways: waysWithSimplifiedGeometry(input.ways, toleranceM),
      stops: input.stops,
    });
    for (const json of [formatPrettierJson(tile), `${JSON.stringify(tile)}\n`]) {
      const buf = Buffer.from(json, 'utf8');
      const gzipBytes = gzipSync(buf, { level: 9 }).byteLength;
      lastGzip = gzipBytes;
      if (gzipBytes <= input.maxGzipBytes && buf.byteLength <= MAX_TILE_RAW_BYTES) {
        return {
          artifact: {
            gh5: input.gh5,
            tile,
            json,
            bytes: buf.byteLength,
            gzipBytes,
          },
          lastGzip,
        };
      }
    }
  }
  return { artifact: null, lastGzip };
}

function encodeTileWithinBudget(input: {
  readonly gh5: Gh5;
  readonly builtIso: string;
  readonly osmIso: string;
  readonly ways: readonly TileWay[];
  readonly stops: readonly TileStop[];
  readonly maxGzipBytes: number;
}): CompiledTileArtifact {
  const full = tryEncodeTile(input);
  if (full.artifact) return full.artifact;

  const reducedStops = stopsWithoutRedundantJunctions(input.ways, input.stops);
  if (reducedStops.length < input.stops.length) {
    const reduced = tryEncodeTile({ ...input, stops: reducedStops });
    if (reduced.artifact) return reduced.artifact;
    throw new Error(
      `Tile ${input.gh5} exceeds ${input.maxGzipBytes} byte gzip budget (${reduced.lastGzip} bytes)`,
    );
  }

  throw new Error(
    `Tile ${input.gh5} exceeds ${input.maxGzipBytes} byte gzip budget (${full.lastGzip} bytes)`,
  );
}

/** Origin Lambda rejects objects above 4.5 MB, so large pretty tiles are stored compact. */
export const MAX_TILE_RAW_BYTES = 4_000_000;

/** Pretty JSON when it fits the gzip and raw budgets; otherwise compact JSON. */
export function serializeRoadTileJson(
  tile: RoadTile,
  maxGzipBytes: number = MAX_TILE_GZIP_BYTES,
): string {
  let lastGzip = 0;
  for (const json of [formatPrettierJson(tile), `${JSON.stringify(tile)}\n`]) {
    const buf = Buffer.from(json, 'utf8');
    const gzipBytes = gzipSync(buf, { level: 9 }).byteLength;
    lastGzip = gzipBytes;
    if (gzipBytes <= maxGzipBytes && buf.byteLength <= MAX_TILE_RAW_BYTES) return json;
  }
  throw new Error(`Tile ${tile.gh5} exceeds ${maxGzipBytes} byte gzip budget (${lastGzip} bytes)`);
}
