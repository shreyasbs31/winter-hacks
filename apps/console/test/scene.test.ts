import { RoadTile, type ClusterChange, type SimFrame } from '@kohra/core/contracts';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { buildConsoleScene, hasTwinSimFrames, simEstimateRows } from '../src/model/scene';

const stopped: ClusterChange = {
  id: 'C-01JFX7Q8M3K2W9V4T6R1Y5Z0AB',
  lvl: 'RED',
  kind: 'STOPPED',
  state: 'ACTIVE',
  road: { way: 1, dir: 1, layer: 0, cls: 'motorway' },
  head: { lat: 28.07121, lon: 77.03452, way: 1, dir: 1, layer: 0, s: 1534.2 },
  tail: { lat: 28.07433, lon: 77.03401, way: 1, dir: 1, layer: 0, s: 1189.0 },
  qlen: 345,
  members: 6,
  warned: 23,
  hzs: ['01JFX7Q8M3K2W9V4T6R1Y5Z0AB'],
  since: 1_000,
  updated: 2_000,
  expires: 9_000,
  gh5: 'ttnfv',
};

const team: ClusterChange = {
  ...stopped,
  id: 'C-01JFX7Q8M3K2W9V4T6R1Y5Z0TM',
  kind: 'TEAM',
  lvl: 'RED_PLUS',
  qlen: 0,
};

const frame: SimFrame = {
  v: 1,
  run: 'run-1',
  kohra: true,
  t: 5_000,
  vehicles: [
    { i: 0, lat: 28.07, lon: 77.03, spd: 20, equipped: true, status: 'DRIVING' },
    { i: 1, lat: 28.071, lon: 77.031, spd: 0, equipped: false, status: 'CRASHED' },
  ],
};

describe('live map scene', () => {
  it('FR-CON-02 draws clusters, team markers and simulated vehicles', () => {
    const scene = buildConsoleScene({
      clusters: [stopped, team],
      incidents: [],
      frames: [frame],
      roads: [],
      nowMs: 4_000,
    });
    expect(scene.clusters).toHaveLength(1);
    expect(scene.clusters[0]?.lvl).toBe('RED');
    expect(scene.teams).toHaveLength(1);
    expect(scene.vehicles).toHaveLength(2);
  });

  it('FR-CON-02 hides a cluster after its expiry time', () => {
    const scene = buildConsoleScene({
      clusters: [stopped, team],
      incidents: [],
      frames: [],
      roads: [],
      nowMs: stopped.expires + 1,
    });
    expect(scene.clusters).toHaveLength(0);
    expect(scene.teams).toHaveLength(0);
    expect(scene.queues).toHaveLength(0);
  });

  it('FR-QUE-06 queue line runs from head to tail with length and age', () => {
    const scene = buildConsoleScene({
      clusters: [stopped],
      incidents: [],
      frames: [],
      roads: [],
      nowMs: 6_000,
    });
    expect(scene.queues).toHaveLength(1);
    expect(scene.queues[0]?.lengthM).toBe(345);
    expect(scene.queues[0]?.ageS).toBe(5);
    expect(scene.queues[0]?.coords[0]).toEqual({ lat: stopped.tail.lat, lon: stopped.tail.lon });
    expect(scene.queues[0]?.coords.at(-1)).toEqual({
      lat: stopped.head.lat,
      lon: stopped.head.lon,
    });
  });

  it('FR-QUE-06 with loaded tiles the queue line traces back from the head along the road', () => {
    const tile = RoadTile.parse(
      JSON.parse(
        readFileSync(new URL('../../../data/tiles/v1/tek3y.json', import.meta.url), 'utf8'),
      ),
    );
    const way = tile.ways[0];
    expect(way).toBeDefined();
    if (!way) return;
    const scene = buildConsoleScene({
      clusters: [
        {
          ...stopped,
          head: { ...stopped.head, way: way.id, dir: 1, s: 80 },
          tail: { ...stopped.tail, way: way.id, dir: 1, s: 10 },
          qlen: 70,
        },
      ],
      incidents: [],
      frames: [],
      roads: [],
      tiles: [tile],
      nowMs: 6_000,
    });
    expect(scene.queues[0]?.coords.length).toBeGreaterThanOrEqual(2);
  });

  it('FR-SIM-06 simulated vehicles are present for the SIMULATED badge', () => {
    const scene = buildConsoleScene({
      clusters: [],
      incidents: [],
      frames: [frame],
      roads: [],
      nowMs: 1,
    });
    expect(scene.vehicles.every((vehicle) => vehicle.key.length > 0)).toBe(true);
    expect(scene.vehicles).toHaveLength(2);
  });

  it('FR-SIM-06 KOHRA and without KOHRA frames stay on separate maps', () => {
    const twin: SimFrame = { ...frame, kohra: false, vehicles: [frame.vehicles[0]!] };
    expect(hasTwinSimFrames([frame, twin])).toBe(true);
    const withKohra = buildConsoleScene({
      clusters: [],
      incidents: [],
      frames: [frame, twin],
      roads: [],
      nowMs: 1,
      kohra: true,
    });
    const withoutKohra = buildConsoleScene({
      clusters: [],
      incidents: [],
      frames: [frame, twin],
      roads: [],
      nowMs: 1,
      kohra: false,
    });
    expect(withKohra.vehicles.every((vehicle) => vehicle.kohra)).toBe(true);
    expect(withoutKohra.vehicles.every((vehicle) => !vehicle.kohra)).toBe(true);
    expect(withKohra.vehicles).toHaveLength(2);
    expect(withoutKohra.vehicles).toHaveLength(1);
  });

  it('FR-SIM-07 results rows come from live frames for the simulation estimate table', () => {
    const rows = simEstimateRows([frame]);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.crashed).toBe(1);
    expect(rows[0]?.driving).toBe(1);
  });
});
