import {
  ROAD_CLASSES,
  type AlertLevel,
  type ClusterChange,
  type IncidentSummary,
  type LatLon,
  type RoadTile,
  type SimFrame,
  type SimVehicle,
} from '@kohra/core/contracts';
import { decodePolyline6, distanceM, traceBack, traceWaysOf } from '@kohra/core/match';

export interface ConsoleRoad {
  readonly id: number;
  readonly cls: string;
  readonly points: readonly LatLon[];
}

export interface ConsoleQueue {
  readonly id: string;
  readonly lvl: AlertLevel;
  readonly lengthM: number;
  readonly ageS: number;
  readonly coords: readonly LatLon[];
}

export interface ConsoleClusterMark {
  readonly id: string;
  readonly lvl: AlertLevel;
  readonly kind: ClusterChange['kind'];
  readonly lat: number;
  readonly lon: number;
}

export interface ConsoleIncidentMark {
  readonly id: string;
  readonly status: IncidentSummary['status'];
  readonly lat: number;
  readonly lon: number;
}

export interface ConsoleTeamMark {
  readonly id: string;
  readonly lat: number;
  readonly lon: number;
}

export interface ConsoleSimMark {
  readonly key: string;
  readonly lat: number;
  readonly lon: number;
  readonly status: SimVehicle['status'];
  readonly kohra: boolean;
}

export interface ConsoleScene {
  readonly clusters: readonly ConsoleClusterMark[];
  readonly queues: readonly ConsoleQueue[];
  readonly incidents: readonly ConsoleIncidentMark[];
  readonly teams: readonly ConsoleTeamMark[];
  readonly vehicles: readonly ConsoleSimMark[];
}

/** FR-SIM-06: live mode publishes a KOHRA run and a without-KOHRA twin. */
export function hasTwinSimFrames(frames: readonly SimFrame[]): boolean {
  let withKohra = false;
  let withoutKohra = false;
  for (const frame of frames) {
    if (frame.kohra) withKohra = true;
    else withoutKohra = true;
    if (withKohra && withoutKohra) return true;
  }
  return false;
}

export function roadsFromTiles(tiles: readonly RoadTile[]): ConsoleRoad[] {
  const roads: ConsoleRoad[] = [];
  const seen = new Set<number>();
  for (const tile of tiles) {
    for (const way of tile.ways) {
      if (seen.has(way.id)) continue;
      seen.add(way.id);
      const points = decodePolyline6(way.g);
      if (points.length < 2) continue;
      roads.push({ id: way.id, cls: ROAD_CLASSES[way.c] ?? 'unclassified', points });
    }
  }
  return roads;
}

function queueCoords(
  cluster: ClusterChange,
  roads: readonly ConsoleRoad[],
  tiles: readonly RoadTile[],
): LatLon[] {
  const head = { lat: cluster.head.lat, lon: cluster.head.lon };
  const tail = { lat: cluster.tail.lat, lon: cluster.tail.lon };
  if (tiles.length > 0) {
    const traced = traceBack(traceWaysOf(tiles), cluster.head, cluster.qlen);
    if (traced.length >= 2) return traced;
  }
  const way = roads.find((road) => road.id === cluster.head.way);
  if (!way) return [tail, head];
  if (distanceM(head, tail) < 1) return [tail, head];
  return [tail, head];
}

export function buildConsoleScene(input: {
  readonly clusters: readonly ClusterChange[];
  readonly incidents: readonly IncidentSummary[];
  readonly frames: readonly SimFrame[];
  readonly roads: readonly ConsoleRoad[];
  readonly tiles?: readonly RoadTile[];
  readonly nowMs: number;
  readonly kohra?: boolean;
}): ConsoleScene {
  const active = input.clusters.filter(
    (cluster) => cluster.state === 'ACTIVE' && cluster.expires > input.nowMs,
  );
  const clusters: ConsoleClusterMark[] = active
    .filter((cluster) => cluster.kind !== 'TEAM')
    .map((cluster) => ({
      id: cluster.id,
      lvl: cluster.lvl,
      kind: cluster.kind,
      lat: cluster.head.lat,
      lon: cluster.head.lon,
    }));
  const teams: ConsoleTeamMark[] = active
    .filter((cluster) => cluster.kind === 'TEAM')
    .map((cluster) => ({
      id: cluster.id,
      lat: cluster.head.lat,
      lon: cluster.head.lon,
    }));
  const queues: ConsoleQueue[] = active
    .filter((cluster) => cluster.qlen > 0)
    .map((cluster) => ({
      id: cluster.id,
      lvl: cluster.lvl,
      lengthM: cluster.qlen,
      ageS: Math.max(0, Math.round((input.nowMs - cluster.since) / 1000)),
      coords: queueCoords(cluster, input.roads, input.tiles ?? []),
    }));
  const incidents: ConsoleIncidentMark[] = input.incidents
    .filter((incident) => incident.status === 'UNCONFIRMED' || incident.status === 'CONFIRMED')
    .map((incident) => ({
      id: incident.id,
      status: incident.status,
      lat: incident.pos.lat,
      lon: incident.pos.lon,
    }));
  const latest = new Map<string, SimFrame>();
  for (const frame of input.frames) {
    const key = `${frame.run}:${frame.kohra ? 'k' : 'n'}`;
    const prev = latest.get(key);
    if (!prev || frame.t >= prev.t) latest.set(key, frame);
  }
  const vehicles: ConsoleSimMark[] = [];
  for (const frame of latest.values()) {
    if (input.kohra !== undefined && frame.kohra !== input.kohra) continue;
    for (const vehicle of frame.vehicles) {
      vehicles.push({
        key: `${frame.run}-${frame.kohra ? 'k' : 'n'}-${vehicle.i}`,
        lat: vehicle.lat,
        lon: vehicle.lon,
        status: vehicle.status,
        kohra: frame.kohra,
      });
    }
  }
  return { clusters, queues, incidents, teams, vehicles };
}

export interface SimEstimateRow {
  readonly run: string;
  readonly kohra: boolean;
  readonly vehicles: number;
  readonly driving: number;
  readonly alerted: number;
  readonly stopped: number;
  readonly crashed: number;
}

/** Live SimFrame counts for the Simulator results table (labelled simulation estimate). */
export function simEstimateRows(frames: readonly SimFrame[]): SimEstimateRow[] {
  const latest = new Map<string, SimFrame>();
  for (const frame of frames) {
    const key = `${frame.run}:${frame.kohra ? '1' : '0'}`;
    const prev = latest.get(key);
    if (!prev || frame.t >= prev.t) latest.set(key, frame);
  }
  return [...latest.values()].map((frame) => {
    const count = (status: SimVehicle['status']) =>
      frame.vehicles.filter((vehicle) => vehicle.status === status).length;
    return {
      run: frame.run,
      kohra: frame.kohra,
      vehicles: frame.vehicles.length,
      driving: count('DRIVING'),
      alerted: count('ALERTED'),
      stopped: count('STOPPED'),
      crashed: count('CRASHED'),
    };
  });
}
