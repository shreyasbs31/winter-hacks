import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { Gh5, ROAD_CLASSES, RoadTile, type TileStopKind } from '@kohra/core/contracts';
import ngeohash from 'ngeohash';
import { afterEach, describe, expect, it } from 'vitest';
import {
  AreasFileSchema,
  MAX_TILE_GZIP_BYTES,
  OSM_ATTRIBUTION,
  StopOverridesFileSchema,
  TestAreasFileSchema,
  TileIndexSchema,
  buildOverpassQuery,
  compileGh5Tile,
  compileOsmToTiles,
  decodePolyline6,
  simplifyPolyline,
  areaBboxGeohashes,
  areaCoverageGeohashes,
  fetchOverpassArea,
  parseOsmMapXml,
  tileIntersectsIndia,
  TileOutsideIndiaError,
  padBboxForNeighbours,
  runBuild,
  readCachedOverpass,
  splitBboxForOverpass,
  ON_DEMAND_OVERPASS_SPAN_DEG,
  type OverpassResponse,
} from '../src/index';
import { main } from '../src/cli';

const CREATED_TMP_DIRS: string[] = [];

function makeTmpDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'kohra-tiles-test-'));
  CREATED_TMP_DIRS.push(dir);
  return dir;
}

afterEach(() => {
  while (CREATED_TMP_DIRS.length > 0) {
    const dir = CREATED_TMP_DIRS.pop();
    if (dir && existsSync(dir)) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe('tiles-builder compiler and CLI', () => {
  it('FR-CTX-01 compiles all 10 road classes, link flags, oneway, speed limits, null ms/n, and precision-6 polylines', () => {
    const highwayTypes = [
      { tag: 'motorway', c: 0, lnk: 0, expectedO: 1 },
      { tag: 'motorway_link', c: 0, lnk: 1, expectedO: 0 },
      { tag: 'trunk', c: 1, lnk: 0, expectedO: 1 },
      { tag: 'trunk_link', c: 1, lnk: 1, expectedO: 0 },
      { tag: 'primary', c: 2, lnk: 0, expectedO: -1 },
      { tag: 'primary_link', c: 2, lnk: 1, expectedO: 0 },
      { tag: 'secondary', c: 3, lnk: 0, expectedO: 0 },
      { tag: 'secondary_link', c: 3, lnk: 1, expectedO: 0 },
      { tag: 'tertiary', c: 4, lnk: 0, expectedO: 0 },
      { tag: 'tertiary_link', c: 4, lnk: 1, expectedO: 0 },
      { tag: 'unclassified', c: 5, lnk: 0, expectedO: 0 },
      { tag: 'residential', c: 6, lnk: 0, expectedO: 0 },
      { tag: 'service', c: 7, lnk: 0, expectedO: 0 },
      { tag: 'living_street', c: 8, lnk: 0, expectedO: 0 },
      { tag: 'track', c: 9, lnk: 0, expectedO: 0 },
    ] as const;

    const elements: OverpassResponse['elements'] = [];
    const baseLat = 13.341234;
    const baseLon = 74.761234;

    highwayTypes.forEach((entry, idx) => {
      const n1 = 100 + idx * 2;
      const n2 = n1 + 1;
      const latOffset = idx * 0.0005;
      elements.push(
        { type: 'node', id: n1, lat: baseLat + latOffset, lon: baseLon },
        { type: 'node', id: n2, lat: baseLat + latOffset + 0.0002, lon: baseLon + 0.0003 },
      );
      const tags: Record<string, string> = { highway: entry.tag };
      if (entry.expectedO === 1 && entry.tag !== 'motorway') tags.oneway = 'yes';
      if (entry.expectedO === -1) tags.oneway = '-1';
      if (idx === 0) {
        tags.maxspeed = '100 km/h';
        tags.name = 'Test Expressway';
      } else if (idx === 2) {
        tags.maxspeed = '50 mph';
        tags.name = 'Trunk Highway';
      } else if (idx === 6) {
        tags.maxspeed = 'signals';
        tags.name = '   ';
      }
      elements.push({ type: 'way', id: 1000 + idx, nodes: [n1, n2], tags });
    });

    elements.push(
      { type: 'node', id: 901, lat: baseLat, lon: baseLon },
      { type: 'node', id: 902, lat: baseLat + 0.0001, lon: baseLon + 0.0001 },
      { type: 'way', id: 9999, nodes: [901, 902], tags: { highway: 'footway' } },
    );

    const compiled = compileOsmToTiles(
      [{ osm3s: { timestamp_osm_base: '2026-12-15T00:00:00Z' }, elements }],
      { builtIso: '2026-12-18T12:00:00.000Z' },
    );

    const gh5 = Gh5.parse(ngeohash.encode(baseLat, baseLon, 5));
    const artifact = compiled.tiles.get(gh5);
    expect(artifact).toBeDefined();
    if (!artifact) return;

    const tile = RoadTile.parse(artifact.tile);
    expect(tile.ways).toHaveLength(highwayTypes.length);
    expect(tile.ways.some((w) => w.id === 9999)).toBe(false);

    for (let idx = 0; idx < highwayTypes.length; idx += 1) {
      const spec = highwayTypes[idx];
      const way = tile.ways.find((w) => w.id === 1000 + idx);
      expect(way).toBeDefined();
      if (!way || !spec) continue;
      expect(way.c).toBe(spec.c);
      expect(ROAD_CLASSES[way.c]).toBeDefined();
      expect(way.lnk).toBe(spec.lnk);
      expect(way.o).toBe(spec.expectedO);
    }

    const motorway = tile.ways.find((w) => w.id === 1000);
    expect(motorway?.ms).toBe(100);
    expect(motorway?.n).toBe('Test Expressway');
    expect(motorway).toBeDefined();
    if (motorway) {
      const decoded = decodePolyline6(motorway.g);
      expect(decoded).toHaveLength(2);
      expect(Math.abs((decoded[0]?.[0] ?? 0) - baseLat)).toBeLessThan(1e-6);
      expect(Math.abs((decoded[0]?.[1] ?? 0) - baseLon)).toBeLessThan(1e-6);
    }

    const trunk = tile.ways.find((w) => w.id === 1002);
    expect(trunk?.ms).toBe(80);
    expect(trunk?.n).toBe('Trunk Highway');

    const unmapped = tile.ways.find((w) => w.id === 1006);
    expect(unmapped?.ms).toBeNull();
    expect(unmapped?.n).toBeNull();
  });

  it('FR-CTX-01 splits ways at junction nodes, populates nx/pv without ID collisions, and duplicates cross-tile ways', () => {
    const osm: OverpassResponse = {
      osm3s: { timestamp_osm_base: '2026-12-15T00:00:00Z' },
      elements: [
        { type: 'node', id: 1, lat: 13.345, lon: 74.72 },
        { type: 'node', id: 2, lat: 13.345, lon: 74.77 },
        { type: 'node', id: 3, lat: 13.345, lon: 74.82 },
        { type: 'node', id: 4, lat: 13.35, lon: 74.77 },
        {
          type: 'way',
          id: 500,
          nodes: [1, 2, 3],
          tags: { highway: 'primary', name: 'Cross Tile Rd' },
        },
        {
          type: 'way',
          id: 501,
          nodes: [2, 4],
          tags: { highway: 'secondary', name: 'North Branch' },
        },
      ],
    };

    const compiled = compileOsmToTiles([osm], { builtIso: '2026-12-18T12:00:00.000Z' });
    const tileWest = compiled.tiles.get(Gh5.parse('tdm5u'));
    const tileMid = compiled.tiles.get(Gh5.parse('tdm5v'));
    const tileEast = compiled.tiles.get(Gh5.parse('tdm5y'));

    expect(tileWest).toBeDefined();
    expect(tileMid).toBeDefined();
    expect(tileEast).toBeDefined();
    if (!tileWest || !tileMid || !tileEast) return;

    const seg1West = tileWest.tile.ways.find((w) => w.id === 500);
    const seg1Mid = tileMid.tile.ways.find((w) => w.id === 500);
    expect(seg1West).toEqual(seg1Mid);
    expect(seg1West?.nx.length).toBe(2);

    const seg2Mid = tileMid.tile.ways.find((w) => w.id !== 500 && w.id !== 501);
    const seg2East = tileEast.tile.ways.find((w) => w.id === seg2Mid?.id);
    expect(seg2Mid).toBeDefined();
    expect(seg2Mid).toEqual(seg2East);
    expect(seg2Mid?.pv).toContain(500);
    expect(seg2Mid?.pv).toContain(501);

    const branchMid = tileMid.tile.ways.find((w) => w.id === 501);
    expect(branchMid?.pv).toContain(500);
    if (seg2Mid) {
      expect(branchMid?.pv).toContain(seg2Mid.id);
    }
  });

  it('FR-CTX-01 duplicates a single long edge across intermediate geohash-5 tiles with no interior vertices', () => {
    const osm: OverpassResponse = {
      osm3s: { timestamp_osm_base: '2026-12-15T00:00:00Z' },
      elements: [
        { type: 'node', id: 1, lat: 13.33, lon: 74.72 },
        { type: 'node', id: 2, lat: 13.33, lon: 74.82 },
        { type: 'way', id: 777, nodes: [1, 2], tags: { highway: 'trunk', oneway: 'yes' } },
      ],
    };

    const compiled = compileOsmToTiles([osm], { builtIso: '2026-12-18T12:00:00.000Z' });
    expect(compiled.tiles.get(Gh5.parse('tdm5u'))?.tile.ways.map((w) => w.id)).toEqual([777]);
    expect(compiled.tiles.get(Gh5.parse('tdm5v'))?.tile.ways.map((w) => w.id)).toEqual([777]);
    expect(compiled.tiles.get(Gh5.parse('tdm5y'))?.tile.ways.map((w) => w.id)).toEqual([777]);
  });

  it('FR-CTX-01 snaps stop-overrides with src override and rejects tiles exceeding 512 KB gzip budget', () => {
    const osm: OverpassResponse = {
      osm3s: { timestamp_osm_base: '2026-12-15T00:00:00Z' },
      elements: [
        { type: 'node', id: 1, lat: 13.35, lon: 74.785 },
        { type: 'node', id: 2, lat: 13.35, lon: 74.792 },
        {
          type: 'way',
          id: 888,
          nodes: [1, 2],
          tags: { highway: 'primary', name: 'Override Test Rd' },
        },
      ],
    };

    const compiled = compileOsmToTiles([osm], {
      builtIso: '2026-12-18T12:00:00.000Z',
      overrides: [{ k: 'sig', lat: 13.3501, lon: 74.7885, note: 'Missing signal' }],
    });
    const tile = compiled.tiles.get(Gh5.parse('tdm5v'));
    expect(tile).toBeDefined();
    if (!tile) return;
    expect(tile.tile.stops).toContainEqual({
      k: 'sig',
      lat: 13.3501,
      lon: 74.7885,
      w: 888,
      src: 'override',
    });
    expect(tile.gzipBytes).toBeLessThanOrEqual(MAX_TILE_GZIP_BYTES);

    expect(() =>
      compileOsmToTiles([osm], {
        builtIso: '2026-12-18T12:00:00.000Z',
        maxGzipBytes: 10,
      }),
    ).toThrow(/gzip budget/);

    const gridNodes: OverpassResponse['elements'] = [];
    const gridWays: OverpassResponse['elements'] = [];
    const originLat = 13.35;
    const originLon = 74.785;
    const grid = 8;
    for (let r = 0; r < grid; r += 1) {
      for (let c = 0; c < grid; c += 1) {
        gridNodes.push({
          type: 'node',
          id: 1_000 + r * grid + c,
          lat: originLat + r * 0.0004,
          lon: originLon + c * 0.0004,
        });
      }
    }
    let wayId = 2_000;
    for (let r = 0; r < grid; r += 1) {
      const nodes: number[] = [];
      for (let c = 0; c < grid; c += 1) nodes.push(1_000 + r * grid + c);
      gridWays.push({
        type: 'way',
        id: wayId,
        nodes,
        tags: { highway: r === 0 ? 'primary' : 'residential', name: `Grid ${wayId}` },
      });
      wayId += 1;
    }
    for (let c = 0; c < grid; c += 1) {
      const nodes: number[] = [];
      for (let r = 0; r < grid; r += 1) nodes.push(1_000 + r * grid + c);
      gridWays.push({
        type: 'way',
        id: wayId,
        nodes,
        tags: { highway: 'residential', name: `Grid ${wayId}` },
      });
      wayId += 1;
    }
    const denseOsm: OverpassResponse = {
      osm3s: { timestamp_osm_base: '2026-12-15T00:00:00Z' },
      elements: [...gridNodes, ...gridWays],
    };
    const fullDense = compileOsmToTiles([denseOsm], {
      builtIso: '2026-12-18T12:00:00.000Z',
      maxGzipBytes: 2_000_000,
    });
    const fullTile = [...fullDense.tiles.values()][0];
    expect(fullTile).toBeDefined();
    if (!fullTile) return;
    expect(fullTile.tile.stops.some((s) => s.k === 'junc')).toBe(true);
    const compactFullGzip = gzipSync(Buffer.from(`${JSON.stringify(fullTile.tile)}\n`, 'utf8'), {
      level: 9,
    }).byteLength;
    const reducedDense = compileOsmToTiles([denseOsm], {
      builtIso: '2026-12-18T12:00:00.000Z',
      maxGzipBytes: compactFullGzip - 1,
    });
    const reducedTile = [...reducedDense.tiles.values()][0];
    expect(reducedTile).toBeDefined();
    if (!reducedTile) return;
    expect(reducedTile.gzipBytes).toBeLessThan(compactFullGzip);
    expect(reducedTile.tile.stops.filter((s) => s.k === 'junc').length).toBeLessThan(
      fullTile.tile.stops.filter((s) => s.k === 'junc').length,
    );
    const primaryWayIds = new Set(reducedTile.tile.ways.filter((w) => w.c === 2).map((w) => w.id));
    expect(reducedTile.tile.stops.some((s) => s.k === 'junc' && primaryWayIds.has(s.w))).toBe(true);

    const simplified = simplifyPolyline(
      [
        [13.35, 74.785],
        [13.35001, 74.7854],
        [13.35002, 74.7858],
        [13.35, 74.792],
      ],
      5,
    );
    expect(simplified).toEqual([
      [13.35, 74.785],
      [13.35, 74.792],
    ]);

    expect(() =>
      compileOsmToTiles([osm], {
        builtIso: '2026-12-18T12:00:00.000Z',
        overrides: [{ k: 'sig', lat: 13.38, lon: 74.79, note: 'Orphan override' }],
      }),
    ).toThrow(/no road within/);
  });

  it('FR-CTX-04 extracts all 10 TileStopKind values from OSM tags and 3-way junctions snapped to nearest way', () => {
    const osm: OverpassResponse = {
      osm3s: { timestamp_osm_base: '2026-12-15T00:00:00Z' },
      elements: [
        { type: 'node', id: 1, lat: 13.34, lon: 74.76 },
        { type: 'node', id: 2, lat: 13.341, lon: 74.76, tags: { highway: 'traffic_signals' } },
        { type: 'node', id: 3, lat: 13.342, lon: 74.76, tags: { highway: 'stop' } },
        { type: 'node', id: 4, lat: 13.343, lon: 74.76, tags: { highway: 'give_way' } },
        { type: 'node', id: 5, lat: 13.344, lon: 74.76 },
        { type: 'node', id: 6, lat: 13.345, lon: 74.76, tags: { barrier: 'toll_booth' } },
        { type: 'node', id: 7, lat: 13.346, lon: 74.76, tags: { railway: 'level_crossing' } },
        { type: 'node', id: 8, lat: 13.347, lon: 74.76 },
        { type: 'node', id: 9, lat: 13.344, lon: 74.762 },
        { type: 'node', id: 10, lat: 13.3425, lon: 74.7602, tags: { highway: 'bus_stop' } },
        { type: 'node', id: 11, lat: 13.3435, lon: 74.7603, tags: { amenity: 'fuel' } },
        { type: 'node', id: 12, lat: 13.3465, lon: 74.7603 },
        { type: 'node', id: 13, lat: 13.3467, lon: 74.7605 },
        { type: 'node', id: 14, lat: 13.348, lon: 74.7602 },
        { type: 'node', id: 15, lat: 13.3482, lon: 74.76 },
        { type: 'node', id: 16, lat: 13.348, lon: 74.7598 },
        { type: 'node', id: 99, lat: 13.358, lon: 74.789, tags: { amenity: 'fuel' } },
        {
          type: 'way',
          id: 100,
          nodes: [1, 2, 3, 4, 5, 6, 7, 8],
          tags: { highway: 'primary', name: 'Main Ave' },
        },
        {
          type: 'way',
          id: 101,
          nodes: [5, 9],
          tags: { highway: 'secondary', name: 'Side Ave' },
        },
        {
          type: 'way',
          id: 102,
          nodes: [8, 14, 15, 16, 8],
          tags: { highway: 'primary', junction: 'roundabout' },
        },
        {
          type: 'way',
          id: 103,
          nodes: [12, 13],
          tags: { amenity: 'parking' },
        },
      ],
    };

    const compiled = compileOsmToTiles([osm], { builtIso: '2026-12-18T12:00:00.000Z' });
    const tile = compiled.tiles.get(Gh5.parse('tdm5v'));
    expect(tile).toBeDefined();
    if (!tile) return;

    const kinds = new Set<TileStopKind>(tile.tile.stops.map((s) => s.k));
    const expectedAll: readonly TileStopKind[] = [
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
    ];
    for (const k of expectedAll) {
      expect(kinds.has(k)).toBe(true);
    }

    expect(tile.tile.stops.some((s) => s.lat === 13.358)).toBe(false);
    expect(tile.tile.stops.every((s) => s.src === 'osm')).toBe(true);

    const rndNodeStops = tile.tile.stops.filter(
      (s) => s.k === 'junc' && Math.abs(s.lat - 13.347) < 1e-5,
    );
    expect(rndNodeStops).toHaveLength(0);
  });

  it('FR-CTX-05 preserves layer, bridge, and tunnel flags and keeps stacked non-intersecting roads unlinked', () => {
    const osm: OverpassResponse = {
      osm3s: { timestamp_osm_base: '2026-12-15T00:00:00Z' },
      elements: [
        { type: 'node', id: 1, lat: 12.97, lon: 77.594 },
        { type: 'node', id: 2, lat: 12.974, lon: 77.594 },
        { type: 'node', id: 3, lat: 12.972, lon: 77.592 },
        { type: 'node', id: 4, lat: 12.972, lon: 77.596 },
        { type: 'node', id: 5, lat: 12.971, lon: 77.593 },
        { type: 'node', id: 6, lat: 12.973, lon: 77.593 },
        {
          type: 'way',
          id: 201,
          nodes: [1, 2],
          tags: { highway: 'trunk', layer: '1', bridge: 'yes', oneway: 'yes' },
        },
        {
          type: 'way',
          id: 202,
          nodes: [3, 4],
          tags: { highway: 'primary' },
        },
        {
          type: 'way',
          id: 203,
          nodes: [5, 6],
          tags: { highway: 'secondary', layer: '-1', tunnel: 'yes' },
        },
      ],
    };

    const compiled = compileOsmToTiles([osm], { builtIso: '2026-12-18T12:00:00.000Z' });
    const tile = compiled.tiles.get(Gh5.parse('tdr1v'));
    expect(tile).toBeDefined();
    if (!tile) return;

    const flyover = tile.tile.ways.find((w) => w.id === 201);
    const ground = tile.tile.ways.find((w) => w.id === 202);
    const tunnel = tile.tile.ways.find((w) => w.id === 203);

    expect(flyover).toMatchObject({ l: 1, b: 1, t: 0, o: 1, nx: [], pv: [] });
    expect(ground).toMatchObject({ l: 0, b: 0, t: 0, o: 0, nx: [], pv: [] });
    expect(tunnel).toMatchObject({ l: -1, b: 0, t: 1, o: 0, nx: [], pv: [] });
  });

  it('FR-CTX-01 live Overpass fetch retries transient 502 errors, rejects XML remarks, and caches raw JSON', async () => {
    const query = buildOverpassQuery({
      name: 'Manipal',
      minLat: 13.32,
      maxLat: 13.358,
      minLon: 74.74,
      maxLon: 74.794,
    });
    expect(query).toContain('(13.32,74.74,13.358,74.794)');

    let attempts = 0;
    const samplePayload: OverpassResponse = {
      osm3s: { timestamp_osm_base: '2026-12-16T00:00:00Z' },
      elements: [
        { type: 'node', id: 1, lat: 13.35, lon: 74.79 },
        { type: 'node', id: 2, lat: 13.351, lon: 74.791 },
        { type: 'way', id: 555, nodes: [1, 2], tags: { highway: 'primary', name: 'Live Rd' } },
      ],
    };

    const tmp = makeTmpDir();
    writeFileSync(
      join(tmp, 'areas.json'),
      JSON.stringify({
        manipal: { name: 'Manipal', minLat: 13.32, maxLat: 13.358, minLon: 74.74, maxLon: 74.794 },
      }),
      'utf8',
    );
    writeFileSync(join(tmp, 'stop-overrides.json'), '[]', 'utf8');

    const summary = await runBuild({
      dataDir: tmp,
      areas: ['manipal'],
      fetch: true,
      builtIso: '2026-12-18T12:00:00.000Z',
      sleepImpl: () => Promise.resolve(),
      postImpl: () => {
        attempts += 1;
        if (attempts === 1) {
          return Promise.resolve({ status: 502, body: 'Gateway Timeout' });
        }
        return Promise.resolve({ status: 200, body: JSON.stringify(samplePayload) });
      },
    });

    const paddedChunks = splitBboxForOverpass(
      padBboxForNeighbours({
        name: 'Manipal',
        minLat: 13.32,
        maxLat: 13.358,
        minLon: 74.74,
        maxLon: 74.794,
      }),
    );
    expect(attempts).toBe(paddedChunks.length + 1);
    expect(existsSync(join(tmp, 'raw', 'manipal.json'))).toBe(true);
    expect(summary.tiles.length).toBeGreaterThanOrEqual(1);
    expect(summary.index.osm).toBe('2026-12-16T00:00:00.000Z');

    await expect(
      fetchOverpassArea(
        'bad',
        { name: 'Bad', minLat: 13.32, maxLat: 13.35, minLon: 74.74, maxLon: 74.79 },
        {
          maxRetries: 0,
          postImpl: () => Promise.resolve({ status: 200, body: '<?xml version="1.0"?><error/>' }),
        },
      ),
    ).rejects.toThrow(/non-JSON/);
  });

  it('FR-CTX-01 documented boxes include the 8 neighbour cells a phone loads at the edge', () => {
    const manipal = {
      name: 'Manipal',
      minLat: 13.32,
      maxLat: 13.358,
      minLon: 74.74,
      maxLon: 74.794,
    };
    const core = new Set(areaBboxGeohashes(manipal));
    const coverage = areaCoverageGeohashes(manipal);
    expect(coverage.length).toBeGreaterThan(core.size);
    const campus = ngeohash.encode(13.353, 74.79, 5);
    expect(core.has(Gh5.parse(campus))).toBe(true);
    for (const neighbour of ngeohash.neighbors(campus)) {
      expect(coverage).toContain(neighbour);
    }
    const padded = padBboxForNeighbours(manipal);
    expect(padded.minLat).toBeLessThan(manipal.minLat);
    expect(padded.maxLon).toBeGreaterThan(manipal.maxLon);
  });

  it('FR-CTX-01 splits a city box into Overpass chunks and merges duplicate ways', async () => {
    const city = {
      name: 'Noida',
      minLat: 28.400667,
      maxLat: 28.63547,
      minLon: 77.292886,
      maxLon: 77.506517,
    };
    const chunks = splitBboxForOverpass(city);
    expect(chunks.length).toBeGreaterThan(1);
    expect(chunks[0]?.minLat).toBe(city.minLat);
    expect(chunks[chunks.length - 1]?.maxLat).toBe(city.maxLat);

    let calls = 0;
    const merged = await fetchOverpassArea('noida', city, {
      sleepImpl: () => Promise.resolve(),
      postImpl: () => {
        calls += 1;
        const payload: OverpassResponse = {
          osm3s: { timestamp_osm_base: '2026-12-19T00:00:00Z' },
          elements: [
            { type: 'node', id: 1, lat: 28.57, lon: 77.32 },
            { type: 'node', id: 2, lat: 28.571, lon: 77.321 },
            { type: 'way', id: 900, nodes: [1, 2], tags: { highway: 'primary' } },
          ],
        };
        return Promise.resolve({ status: 200, body: JSON.stringify(payload) });
      },
    });

    expect(calls).toBe(chunks.length);
    expect(merged.elements.filter((el) => el.type === 'way')).toHaveLength(1);
    expect(merged.elements).toHaveLength(3);
  });

  it('NFR-15 emits OpenStreetMap ODbL attribution in manifest without violating RoadTile strict schema', async () => {
    const tmp = makeTmpDir();
    writeFileSync(
      join(tmp, 'areas.json'),
      JSON.stringify({
        manipal: { name: 'Manipal', minLat: 13.32, maxLat: 13.358, minLon: 74.74, maxLon: 74.794 },
      }),
      'utf8',
    );
    writeFileSync(join(tmp, 'stop-overrides.json'), '[]', 'utf8');
    const cached: OverpassResponse = {
      osm3s: { timestamp_osm_base: '2026-12-15T00:00:00Z', copyright: OSM_ATTRIBUTION },
      elements: [
        { type: 'node', id: 1, lat: 13.35, lon: 74.79 },
        { type: 'node', id: 2, lat: 13.351, lon: 74.791 },
        { type: 'way', id: 600, nodes: [1, 2], tags: { highway: 'secondary' } },
      ],
    };
    const rawDir = join(tmp, 'raw');
    const { mkdirSync } = await import('node:fs');
    mkdirSync(rawDir, { recursive: true });
    writeFileSync(join(rawDir, 'manipal.json'), JSON.stringify(cached), 'utf8');

    const exitCode = await main([
      '--areas',
      'manipal',
      '--data-dir',
      tmp,
      '--built',
      '2026-12-18T12:00:00.000Z',
    ]);
    expect(exitCode).toBe(0);

    const manifest = TileIndexSchema.parse(
      JSON.parse(readFileSync(join(tmp, 'tiles', 'v1', 'index.json'), 'utf8')),
    );
    expect(manifest.attribution).toContain('OpenStreetMap');
    expect(manifest.licence).toBe('ODbL');

    const tileJson: unknown = JSON.parse(
      readFileSync(join(tmp, 'tiles', 'v1', 'tdm5v.json'), 'utf8'),
    );
    expect(() => RoadTile.parse(tileJson)).not.toThrow();
  });

  it('FR-CTX-01, FR-SIM-10, NFR-15 validates checked-in data config files, built tiles, gzip budgets, and ODbL manifest', () => {
    const repoRoot = resolve(fileURLToPath(import.meta.url), '..', '..', '..', '..');
    const dataDir = join(repoRoot, 'data');

    const areas = AreasFileSchema.parse(
      JSON.parse(readFileSync(join(dataDir, 'areas.json'), 'utf8')),
    );
    expect(Object.keys(areas).sort()).toEqual([
      'delhi',
      'greater-noida',
      'manipal',
      'noida',
      'nuh',
      'pune',
      'yamuna',
    ]);

    const testAreas = TestAreasFileSchema.parse(
      JSON.parse(readFileSync(join(dataDir, 'test-areas.json'), 'utf8')),
    );
    expect(testAreas.length).toBeGreaterThanOrEqual(1);

    const overrides = StopOverridesFileSchema.parse(
      JSON.parse(readFileSync(join(dataDir, 'stop-overrides.json'), 'utf8')),
    );
    expect(overrides.length).toBeGreaterThanOrEqual(1);

    const tilesDir = join(dataDir, 'tiles', 'v1');
    const manifest = TileIndexSchema.parse(
      JSON.parse(readFileSync(join(tilesDir, 'index.json'), 'utf8')),
    );
    expect(manifest.attribution).toContain('OpenStreetMap');
    expect(manifest.licence).toBe('ODbL');
    expect(manifest.tiles.length).toBeGreaterThanOrEqual(4);

    let hasOverrideStop = false;
    for (const entry of manifest.tiles) {
      const tilePath = join(tilesDir, `${entry.gh5}.json`);
      const raw = readFileSync(tilePath, 'utf8');
      const parsed = RoadTile.parse(JSON.parse(raw));
      const gzipBytes = gzipSync(Buffer.from(raw, 'utf8'), { level: 9 }).byteLength;
      expect(gzipBytes).toBeLessThanOrEqual(MAX_TILE_GZIP_BYTES);
      expect(gzipBytes).toBe(entry.gzipBytes);
      if (parsed.stops.some((s) => s.src === 'override')) {
        hasOverrideStop = true;
      }
    }
    expect(hasOverrideStop).toBe(true);
  }, 120_000);

  it('FR-CTX-01 checked-in tiles include every coverage cell the cached extracts can compile', () => {
    const repoRoot = resolve(fileURLToPath(import.meta.url), '..', '..', '..', '..');
    const dataDir = join(repoRoot, 'data');
    const areas = AreasFileSchema.parse(
      JSON.parse(readFileSync(join(dataDir, 'areas.json'), 'utf8')),
    );
    const overrides = StopOverridesFileSchema.parse(
      JSON.parse(readFileSync(join(dataDir, 'stop-overrides.json'), 'utf8')),
    );
    const tilesDir = join(dataDir, 'tiles', 'v1');
    const manifest = TileIndexSchema.parse(
      JSON.parse(readFileSync(join(tilesDir, 'index.json'), 'utf8')),
    );
    const listed = new Set(manifest.tiles.map((entry) => entry.gh5));

    for (const [id, bbox] of Object.entries(areas)) {
      const raw = readCachedOverpass(join(dataDir, 'raw'), id);
      const allowed = new Set(areaCoverageGeohashes(bbox));
      const compiled = compileOsmToTiles([raw], { overrides, allowedTiles: allowed });
      for (const gh5 of compiled.tiles.keys()) {
        expect(existsSync(join(tilesDir, `${gh5}.json`)), `${id} ${gh5} tile file`).toBe(true);
        expect(listed.has(gh5), `${id} ${gh5} listed in index`).toBe(true);
      }
    }
  }, 360_000);

  it('FR-CTX-01 parses OSM map XML into the compiler Overpass shape', () => {
    const parsed = parseOsmMapXml(`<?xml version="1.0"?>
<osm>
  <node id="1" lat="19.07" lon="72.87"/>
  <node id="2" lat="19.071" lon="72.871">
    <tag k="highway" v="traffic_signals"/>
  </node>
  <way id="10">
    <nd ref="1"/>
    <nd ref="2"/>
    <tag k="highway" v="residential"/>
  </way>
</osm>`);
    expect(parsed.elements).toHaveLength(3);
    expect(parsed.elements[2]).toMatchObject({
      type: 'way',
      id: 10,
      nodes: [1, 2],
      tags: { highway: 'residential' },
    });
  });

  it('FR-CTX-01 treats Mumbai as India and London as outside India', () => {
    expect(tileIntersectsIndia('te7ud')).toBe(true);
    expect(tileIntersectsIndia('w41fq')).toBe(true);
    expect(tileIntersectsIndia('gcpvj')).toBe(false);
  });

  it('FR-CTX-01 refuses to compile a tile outside India', async () => {
    await expect(compileGh5Tile('gcpvj')).rejects.toBeInstanceOf(TileOutsideIndiaError);
  });

  it('FR-CTX-01 splits a padded India cell into Overpass quarters for on-demand compile', () => {
    const [minLat, minLon, maxLat, maxLon] = ngeohash.decode_bbox('tdr1v');
    const chunks = splitBboxForOverpass(
      padBboxForNeighbours({ name: 'tdr1v', minLat, maxLat, minLon, maxLon }, 0.006),
      ON_DEMAND_OVERPASS_SPAN_DEG,
    );
    expect(chunks.length).toBe(4);
  });

  it('FR-CTX-01 compiles a missing India cell, including an empty road tile', async () => {
    const empty = await compileGh5Tile('te7ud', {
      postImpl: () =>
        Promise.resolve({
          status: 200,
          body: JSON.stringify({
            osm3s: { timestamp_osm_base: '2026-12-19T00:00:00Z' },
            elements: [],
          }),
        }),
    });
    expect(RoadTile.parse(empty).gh5).toBe('te7ud');
    expect(empty.ways).toEqual([]);

    const [minLat, minLon, maxLat, maxLon] = ngeohash.decode_bbox('te7ud');
    const lat = (minLat + maxLat) / 2;
    const lon = (minLon + maxLon) / 2;
    const withRoad = await compileGh5Tile('te7ud', {
      postImpl: () =>
        Promise.resolve({
          status: 200,
          body: JSON.stringify({
            osm3s: { timestamp_osm_base: '2026-12-19T00:00:00Z' },
            elements: [
              { type: 'node', id: 1, lat, lon },
              { type: 'node', id: 2, lat: lat + 0.0004, lon: lon + 0.0004 },
              {
                type: 'way',
                id: 10,
                nodes: [1, 2],
                tags: { highway: 'residential' },
              },
            ],
          }),
        }),
    });
    expect(withRoad.ways.length).toBeGreaterThan(0);
  });

  it('FR-CTX-01 applies stop-overrides when compiling a missing India cell', async () => {
    const gh5 = ngeohash.encode(13.35, 74.7885, 5);
    const tile = await compileGh5Tile(gh5, {
      overrides: [{ k: 'sig', lat: 13.35, lon: 74.7885, note: 'Missing signal' }],
      postImpl: () =>
        Promise.resolve({
          status: 200,
          body: JSON.stringify({
            osm3s: { timestamp_osm_base: '2026-12-19T00:00:00Z' },
            elements: [
              { type: 'node', id: 1, lat: 13.3498, lon: 74.7883 },
              { type: 'node', id: 2, lat: 13.3504, lon: 74.7889 },
              {
                type: 'way',
                id: 10,
                nodes: [1, 2],
                tags: { highway: 'secondary' },
              },
            ],
          }),
        }),
    });
    expect(tile.stops.some((stop) => stop.src === 'override')).toBe(true);
  });
});
