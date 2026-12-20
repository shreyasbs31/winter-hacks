import {
  RoadTile,
  type LatLon,
  type RoadTile as RoadTileType,
  type TileStop,
  type TileWay,
} from '@kohra/core/contracts';
import { decodePolyline6 } from '@kohra/core/match';
import { encodeGh5, gh5CellsAlong, offsetLatLon } from './geo';
import { encodePolyline6 } from './polyline';
import type { RoadKind } from './scenario';

const BUILT = '2026-12-18T06:00:00.000Z';
const OSM = '2026-12-15T00:00:00.000Z';

export const FIXTURE_START: LatLon = { lat: 28.07121, lon: 77.03452 };

export interface FixtureRoad {
  readonly tiles: readonly RoadTileType[];
  readonly points: readonly LatLon[];
  readonly wayId: number;
  readonly start: LatLon;
}

function densify(origin: LatLon, headingNorth: boolean, lengthM: number, stepM: number): LatLon[] {
  const points: LatLon[] = [];
  const sign = headingNorth ? 1 : -1;
  for (let s = 0; s <= lengthM + 1e-6; s += stepM) {
    points.push(offsetLatLon(origin, sign * s, 0));
  }
  const last = points[points.length - 1];
  const end = offsetLatLon(origin, sign * lengthM, 0);
  if (!last || last.lat !== end.lat || last.lon !== end.lon) points.push(end);
  return points;
}

function makeWay(
  id: number,
  points: readonly LatLon[],
  opts: { c: number; o: -1 | 0 | 1; n: string; ms: number },
): TileWay {
  return {
    id,
    c: opts.c,
    lnk: 0,
    o: opts.o,
    l: 0,
    b: 0,
    t: 0,
    ms: opts.ms,
    n: opts.n,
    g: encodePolyline6(points),
    nx: [],
    pv: [],
  };
}

function tilesForWay(
  way: TileWay,
  stops: readonly TileStop[],
  points: readonly LatLon[],
): RoadTileType[] {
  const cells = gh5CellsAlong(points);
  return cells.map((gh5) =>
    RoadTile.parse({
      v: 1,
      gh5,
      built: BUILT,
      osm: OSM,
      ways: [way],
      stops: stops.filter((stop) => encodeGh5(stop.lat, stop.lon) === gh5),
    }),
  );
}

/** Hand-made tiles so tests run before nuh/yamuna OSM tiles exist. */
export function buildFixtureRoad(kind: RoadKind, start: LatLon = FIXTURE_START): FixtureRoad {
  if (kind === 'motorway') {
    const origin = offsetLatLon(start, -1800, 0);
    const points = densify(origin, true, 8000, 50);
    const way = makeWay(900_000_001, points, {
      c: 0,
      o: 1,
      n: 'Delhi-Mumbai Expressway',
      ms: 120,
    });
    return { tiles: tilesForWay(way, [], points), points, wayId: way.id, start };
  }

  if (kind === 'city') {
    const origin = offsetLatLon(start, -1800, 0);
    const points = densify(origin, true, 5000, 40);
    const way = makeWay(900_000_002, points, {
      c: 2,
      o: 1,
      n: 'Nuh city road',
      ms: 50,
    });
    const stops: TileStop[] = [];
    for (let s = 1800; s <= 4200; s += 400) {
      const pos = offsetLatLon(origin, s, 0);
      stops.push({ k: 'sig', lat: pos.lat, lon: pos.lon, w: way.id, src: 'osm' });
    }
    return { tiles: tilesForWay(way, stops, points), points, wayId: way.id, start };
  }

  const origin = offsetLatLon(start, -1800, 0);
  const points = densify(origin, true, 5000, 40);
  const way = makeWay(900_000_003, points, {
    c: 3,
    o: 0,
    n: 'Nuh two-way road',
    ms: 60,
  });
  return { tiles: tilesForWay(way, [], points), points, wayId: way.id, start };
}

export function fixturePointsFromTiles(tiles: readonly RoadTileType[], wayId: number): LatLon[] {
  for (const tile of tiles) {
    const way = tile.ways.find((item) => item.id === wayId);
    if (way) return [...decodePolyline6(way.g)];
  }
  return [];
}
