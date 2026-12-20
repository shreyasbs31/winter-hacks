import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { config } from '@kohra/core/contracts';
import { createGreedyMatcher } from '@kohra/core/match';
import { parseCliArgs } from './args';
import { formatTraceReport, listEvent } from './format';
import { encodeGh5, neighbors9 } from './geohash';
import { findRepoRoot } from './repo';
import { replayTrace } from './replay';
import { loadTestAreas, loadTiles } from './tiles';
import { parseTraceJson } from './trace';

const here = dirname(fileURLToPath(import.meta.url));
const fixturesDir = join(here, '..', 'fixtures');
const repoRoot = findRepoRoot(here);
const tilesDir = join(repoRoot, 'data', 'tiles', 'v1');
const testAreas = loadTestAreas(join(repoRoot, 'data', 'test-areas.json'));

function loadFixture(name: string) {
  const raw: unknown = JSON.parse(readFileSync(join(fixturesDir, name), 'utf8'));
  return parseTraceJson(raw);
}

function replayFixture(name: string) {
  return replayTrace(loadFixture(name), { tilesDir, testAreas, testAreasEnabled: true });
}

describe('trace JSON formats', () => {
  it('FR-SIM-09 accepts { v:1, samples }, a raw TraceSample array, and { traces }', () => {
    const sample = {
      kind: 'gps' as const,
      tMs: 1_766_030_400_000,
      data: {
        lat: 13.336627,
        lon: 74.776903,
        accM: 5,
        speedMs: 10,
        headingDeg: 0,
        tMs: 1_766_030_400_000,
      },
    };
    expect(parseTraceJson({ v: 1, samples: [sample] })).toEqual([sample]);
    expect(parseTraceJson([sample])).toEqual([sample]);
    expect(parseTraceJson({ traces: [sample] })).toEqual([sample]);
  });
});

describe('CLI args', () => {
  it('FR-SIM-09 defaults --traces to tools/traces', () => {
    expect(parseCliArgs([])).toEqual({ tracesDir: 'tools/traces' });
    expect(parseCliArgs(['--', '--traces', 'tools/replay-report/fixtures'])).toEqual({
      tracesDir: 'tools/replay-report/fixtures',
    });
  });
});

describe('geohash coverage', () => {
  it('FR-CTX-01 loads the GPS cell and its eight neighbours', () => {
    const gh5 = encodeGh5(13.336627, 74.776903);
    expect(gh5).toBe('tdm5v');
    const cells = neighbors9(gh5);
    expect(cells).toHaveLength(9);
    expect(cells).toContain('tdm5v');
    expect(cells).toContain('tdm5u');
  });

  it('FR-CTX-01 replay-report geohash-5 matches the tile builder on a cell split line', () => {
    expect(encodeGh5(28.125, 77.16796875)).toBe('tsyzg');
  });
});

describe('replay through estimate, match and detect', () => {
  it('FR-SIM-09 a recorded drive replays the same way every time', () => {
    const first = replayFixture('unexpected-stop.json');
    const second = replayFixture('unexpected-stop.json');
    expect(second.events).toEqual(first.events);
    expect(second.nomap).toEqual(first.nomap);
    expect(second.counts).toEqual(first.counts);
  });

  it('FR-SIM-09 lists every event with type, t, gh5, pos, road and flags', () => {
    const result = replayFixture('unexpected-stop.json');
    expect(result.events.length).toBeGreaterThan(0);
    for (const event of result.events) {
      const listed = listEvent(event);
      expect(listed).toEqual({
        type: event.type,
        t: event.t,
        gh5: event.gh5,
        pos: event.pos,
        road: event.road,
        flags: event.flags,
      });
    }
    const report = formatTraceReport('unexpected-stop.json', result);
    expect(report).toContain('=== unexpected-stop.json ===');
    expect(report).toContain('"type":');
    expect(report).toContain('STOPPED or HARD_BRAKE:');
  });

  it('FR-DET-02 unexpected stop on a mapped tertiary road emits STOPPED', () => {
    const result = replayFixture('unexpected-stop.json');
    expect(result.nomap).toEqual([]);
    expect(result.events.some((event) => event.type === 'STOPPED')).toBe(true);
    expect(result.hadStoppedOrHardBrake).toBe(true);
    const stopped = result.events.find((event) => event.type === 'STOPPED');
    expect(stopped?.road).not.toBeNull();
    expect(stopped?.flags.sim).toBe(false);
  });

  it('FR-CTX-04 stop at a mapped junction stays silent', () => {
    const result = replayFixture('junction-stop.json');
    expect(result.nomap).toEqual([]);
    expect(result.events.some((event) => event.type === 'STOPPED')).toBe(false);
    expect(result.events.some((event) => event.type === 'HARD_BRAKE')).toBe(false);
    expect(result.hadStoppedOrHardBrake).toBe(false);
  });

  it('FR-CTX-01 missing tile reports nomap for those fixes and continues', () => {
    const result = replayFixture('nomap.json');
    expect(result.nomap.length).toBeGreaterThan(0);
    expect(result.nomap[0]?.gh5).toBe('t9cbb');
    expect(result.events).toEqual([]);
    const report = formatTraceReport('nomap.json', result);
    expect(report).toContain('nomap');
  });

  it('FR-DET-04 alertedAtMs lets QUEUE_JOIN fire for a hazard beyond queue.aheadM', () => {
    const start = { lat: 28.11291, lon: 77.14283 };
    const headingDeg = 186;
    const cells = new Set(neighbors9(encodeGh5(start.lat, start.lon)));
    for (let distM = 0; distM <= 2000; distM += 200) {
      const lat = start.lat - distM / 111_320;
      for (const cell of neighbors9(encodeGh5(lat, start.lon))) cells.add(cell);
    }
    const tiles = loadTiles(tilesDir, [...cells]);
    const matcher = createGreedyMatcher({
      tiles,
      testAreas,
      testAreasEnabled: true,
      cfg: config,
    });
    const snap = matcher.matchFix({
      lat: start.lat,
      lon: start.lon,
      accM: 5,
      speedMs: 25,
      headingDeg,
      tMs: 0,
    });
    expect(snap.path).not.toBeNull();
    expect(snap.match).not.toBeNull();
    const path = snap.path;
    const match = snap.match;
    if (!path || !match) return;

    const poseAt = (alongM: number) => {
      for (let i = 1; i < path.points.length; i += 1) {
        const a = path.points[i - 1];
        const b = path.points[i];
        if (!a || !b) continue;
        if (alongM <= b.alongM) {
          const span = b.alongM - a.alongM;
          const t = span > 0 ? (alongM - a.alongM) / span : 0;
          return { lat: a.lat + (b.lat - a.lat) * t, lon: a.lon + (b.lon - a.lon) * t };
        }
      }
      const last = path.points[path.points.length - 1];
      if (!last) throw new Error('empty look-ahead path');
      return { lat: last.lat, lon: last.lon };
    };

    const hazardAlongM = 700;
    const hazard = poseAt(hazardAlongM);
    const hzMatch = matcher.matchFix({
      lat: hazard.lat,
      lon: hazard.lon,
      accM: 5,
      speedMs: 0,
      headingDeg: match.segmentHeadingDeg,
      tMs: 1,
    }).match;
    expect(hzMatch).not.toBeNull();
    if (!hzMatch) return;

    const t0 = 1_766_030_400_000;
    let speedMs = 25;
    let alongM = 0;
    const samples: Array<{
      kind: 'gps';
      tMs: number;
      data: {
        lat: number;
        lon: number;
        accM: number;
        speedMs: number;
        headingDeg: number;
        tMs: number;
      };
    }> = [];
    for (let i = 0; i <= 16; i += 1) {
      const pose = poseAt(alongM);
      const gapM = hazardAlongM - alongM;
      if (gapM <= 420) speedMs = Math.max(16, speedMs - 4);
      samples.push({
        kind: 'gps',
        tMs: t0 + i * 1000,
        data: {
          lat: pose.lat,
          lon: pose.lon,
          accM: 5,
          speedMs,
          headingDeg: match.segmentHeadingDeg,
          tMs: t0 + i * 1000,
        },
      });
      alongM += speedMs;
      if (gapM < 310) break;
    }

    const silent = replayTrace(samples, { tilesDir, testAreas, testAreasEnabled: true });
    expect(silent.events.some((event) => event.type === 'HARD_BRAKE')).toBe(true);
    expect(silent.events.some((event) => event.type === 'QUEUE_JOIN')).toBe(false);

    const hz = {
      v: 1 as const,
      hz: '01JFX7Q8M3K2W9V4T6R1Y5Z0AB',
      seq: 1,
      ref: null,
      home: encodeGh5(hazard.lat, hazard.lon),
      type: 'STOPPED' as const,
      t: t0 - 1000,
      sts: t0 - 1000,
      gh5: encodeGh5(hazard.lat, hazard.lon),
      pos: { lat: hazard.lat, lon: hazard.lon, acc: 5 },
      spd: 0,
      spdBefore: 22,
      hdg: hzMatch.segmentHeadingDeg,
      road: {
        way: hzMatch.way,
        dir: hzMatch.dir,
        cls: hzMatch.cls,
        layer: hzMatch.layer,
        s: hzMatch.sM,
        name: hzMatch.name,
      },
      prof: 'HEAVY' as const,
      decel: 4,
      flags: {
        noMotion: false,
        noMount: false,
        gradual: false,
        fog: true,
        sim: false,
        test: false,
      },
      app: 'replay-report',
    };
    const withHazard = replayTrace([{ kind: 'hz', tMs: t0 - 1000, data: hz }, ...samples], {
      tilesDir,
      testAreas,
      testAreasEnabled: true,
    });
    expect(withHazard.events.some((event) => event.type === 'QUEUE_JOIN')).toBe(true);
    expect(withHazard.events.some((event) => event.type === 'HARD_BRAKE')).toBe(false);
  });

  it('FR-DET-04 a recorded hazard ahead becomes QUEUE_JOIN instead of a new stop', () => {
    const samples = loadFixture('unexpected-stop.json');
    const baseline = replayFixture('unexpected-stop.json');
    const stopped = baseline.events.find((event) => event.type === 'STOPPED');
    expect(stopped?.road).toBeTruthy();
    const road = stopped?.road;
    if (!road) return;
    const ahead = {
      v: 1 as const,
      hz: '01JFX7Q8M3K2W9V4T6R1Y5Z0AB',
      seq: 1,
      ref: null,
      home: encodeGh5(13.3372, 74.776962),
      type: 'STOPPED' as const,
      t: 1_766_030_399_000,
      sts: 1_766_030_399_000,
      gh5: encodeGh5(13.3372, 74.776962),
      pos: { lat: 13.3372, lon: 74.776962, acc: 5 },
      spd: 0,
      spdBefore: 11,
      hdg: 0,
      road: { ...road, s: road.s + 200 },
      prof: 'CAR' as const,
      decel: null,
      flags: {
        noMotion: false,
        noMount: false,
        gradual: false,
        fog: true,
        sim: false,
        test: false,
      },
      app: 'replay-report',
    };
    const withHazard = replayTrace(
      [{ kind: 'hz', tMs: 1_766_030_399_000, data: ahead }, ...samples],
      { tilesDir, testAreas, testAreasEnabled: true },
    );
    expect(withHazard.events.some((event) => event.type === 'QUEUE_JOIN')).toBe(true);
    expect(withHazard.events.some((event) => event.type === 'STOPPED')).toBe(false);
  });

  it('FR-DET-01 replay feeds the detector from the estimator, not raw GPS speed', () => {
    const samples = loadFixture('unexpected-stop.json');
    const jumped = samples.map((sample, index) => {
      if (sample.kind !== 'gps' || index !== 3) return sample;
      return {
        ...sample,
        data: { ...sample.data, speedMs: 80 },
      };
    });
    const clean = replayTrace(samples, { tilesDir, testAreas, testAreasEnabled: true });
    const withJump = replayTrace(jumped, { tilesDir, testAreas, testAreasEnabled: true });
    expect(withJump.events.map((event) => event.type)).toEqual(
      clean.events.map((event) => event.type),
    );
  });
});
