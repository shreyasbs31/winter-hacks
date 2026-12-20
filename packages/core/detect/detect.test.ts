import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  ClusterId,
  Event,
  Hz,
  ROAD_CLASSES,
  config,
  type Gh5,
  type Pos,
  type RoadClass,
  type RoadTile,
  type VehicleProfile,
} from '@kohra/core/contracts';
import { createSpeedEstimator, type EstimateSnapshot } from '@kohra/core/estimate';
import {
  createGreedyMatcher,
  type MatchSnapshot,
  type RoadMatch,
  type StopContext,
} from '@kohra/core/match';
import {
  createHazardDetector,
  type CrashReportInput,
  type DetectInput,
  type HazardDetector,
  type KnownHazardTarget,
  type SosReportInput,
} from './index';

const BASE_TIME_MS = 1_766_030_400_000;
const BASE_GH5: Gh5 = 'tsyz8';
const OTHER_GH5: Gh5 = 'ttnfv';
const BASE_POS: Pos = { lat: 28.07121, lon: 77.03452, acc: 5 };
const CLUSTER_A = 'C-01JFX7Q8M3K2W9V4T6R1Y5Z0AB';
const CLUSTER_B = 'C-01JFX7Q8M3K2W9V4T6R1Y5Z0AC';
const HZ_FAST_A = '01JFX7Q8M3K2W9V4T6R1Y5Z0AD';

const kmh = (v: number): number => v / 3.6;

function makeEstimate(overrides: Partial<EstimateSnapshot> = {}): EstimateSnapshot {
  return {
    vEstMs: kmh(60),
    aEstMs2: 0,
    still: false,
    mountCalibrated: true,
    mountState: {
      kind: 'calibrated',
      uz: { x: 0, y: 0, z: 1 },
      ux: { x: 1, y: 0, z: 0 },
      r2: 0.92,
    },
    hasMotion: true,
    headingDeg: 180,
    speedSource: 'kalman_mounted',
    lastGpsRejected: false,
    tMs: BASE_TIME_MS,
    ...overrides,
  };
}

function makeRoadMatch(overrides: Partial<RoadMatch> = {}): RoadMatch {
  return {
    way: 123456789,
    dir: 1,
    sM: 1500,
    lateralM: 2,
    cls: 'motorway',
    layer: 0,
    bridge: false,
    tunnel: false,
    link: false,
    name: 'Delhi-Mumbai Expressway',
    speedLimitKmh: 100,
    wayLengthM: 5000,
    segmentHeadingDeg: 180,
    ...overrides,
  };
}

function makeMatch(options?: {
  match?: RoadMatch | null;
  stopContext?: StopContext;
  inTestArea?: boolean;
  effectiveCls?: RoadClass | null;
  hasTileCoverage?: boolean;
}): MatchSnapshot {
  const match = options && 'match' in options ? (options.match ?? null) : makeRoadMatch();
  const inTestArea = options?.inTestArea ?? false;
  const effectiveCls =
    options && 'effectiveCls' in options
      ? (options.effectiveCls ?? null)
      : match === null
        ? null
        : inTestArea
          ? config.test.roadClass
          : match.cls;
  const stopContext: StopContext =
    options?.stopContext ??
    (match === null ? { expected: true, reason: 'off_road' } : { expected: false });
  return {
    match,
    path: null,
    stopContext,
    inTestArea,
    effectiveCls,
    hasTileCoverage: options?.hasTileCoverage ?? true,
  };
}

function makeTarget(overrides: Partial<KnownHazardTarget> = {}): KnownHazardTarget {
  return {
    ref: CLUSTER_A,
    home: OTHER_GH5,
    lvl: 'RED',
    head: { lat: 28.073, lon: 77.03452 },
    tail: { lat: 28.072, lon: 77.03452 },
    way: 123456789,
    dir: 1,
    layer: 0,
    alongPathM: 100,
    distanceM: 100,
    warnDistM: 400,
    alertedAtMs: null,
    ...overrides,
  };
}

function makeStepInput(
  nowMs: number,
  overrides: Partial<Omit<DetectInput, 'nowMs'>> = {},
): DetectInput {
  const estimate = overrides.estimate ?? makeEstimate({ tMs: nowMs });
  return {
    nowMs,
    gh5: overrides.gh5 ?? BASE_GH5,
    pos: overrides.pos ?? BASE_POS,
    estimate: { ...estimate, tMs: nowMs },
    match: overrides.match ?? makeMatch(),
    knownHazards: overrides.knownHazards ?? [],
    profile: overrides.profile ?? 'CAR',
    fogMode: overrides.fogMode ?? true,
    sim: overrides.sim ?? false,
    appVersion: overrides.appVersion ?? '1.0.0',
    trigger: overrides.trigger ?? 'gps',
  };
}

function makeCrashInput(
  nowMs: number,
  overrides: Partial<Omit<CrashReportInput, 'nowMs'>> = {},
): CrashReportInput {
  const estimate = overrides.estimate ?? makeEstimate({ vEstMs: 0, still: true, tMs: nowMs });
  return {
    nowMs,
    gh5: overrides.gh5 ?? BASE_GH5,
    pos: overrides.pos ?? BASE_POS,
    estimate: { ...estimate, tMs: nowMs },
    match: overrides.match ?? makeMatch(),
    knownHazards: overrides.knownHazards ?? [],
    profile: overrides.profile ?? 'CAR',
    fogMode: overrides.fogMode ?? true,
    sim: overrides.sim ?? false,
    appVersion: overrides.appVersion ?? '1.0.0',
    manual: overrides.manual ?? true,
  };
}

function makeSosInput(
  nowMs: number,
  outcome: 'SOS_OK' | 'SOS_HELP',
  overrides: Partial<Omit<SosReportInput, 'nowMs' | 'outcome'>> = {},
): SosReportInput {
  const estimate = overrides.estimate ?? makeEstimate({ vEstMs: 0, still: true, tMs: nowMs });
  return {
    outcome,
    nowMs,
    gh5: overrides.gh5 ?? BASE_GH5,
    pos: overrides.pos ?? BASE_POS,
    estimate: { ...estimate, tMs: nowMs },
    match: overrides.match ?? makeMatch(),
    profile: overrides.profile ?? 'CAR',
    fogMode: overrides.fogMode ?? true,
    sim: overrides.sim ?? false,
    appVersion: overrides.appVersion ?? '1.0.0',
  };
}

function makeSeqHzFactory(): (nowMs: number) => string {
  let n = 0;
  return () => {
    n += 1;
    return `01JFXDETECTOR00000000${String(n).padStart(5, '0')}`;
  };
}

type BeaconEvent = Extract<Event, { hz: string; seq: number }>;

function parseBeaconEvent(raw: unknown): BeaconEvent {
  const ev = Event.parse(raw);
  if (ev.hz === null || ev.seq === null) {
    throw new Error(`Expected beacon event, got ${ev.type}`);
  }
  return ev;
}

function encodeSignedVarint(val: number): string {
  let sgn = val < 0 ? ~(val << 1) : val << 1;
  let out = '';
  while (sgn >= 0x20) {
    out += String.fromCharCode((0x20 | (sgn & 0x1f)) + 63);
    sgn >>>= 5;
  }
  out += String.fromCharCode(sgn + 63);
  return out;
}

function encodePolyline6(
  points: ReadonlyArray<{ readonly lat: number; readonly lon: number }>,
): string {
  let out = '';
  let prevLat = 0;
  let prevLon = 0;
  for (const pt of points) {
    const latE6 = Math.round(pt.lat * 1e6);
    const lonE6 = Math.round(pt.lon * 1e6);
    out += encodeSignedVarint(latE6 - prevLat);
    out += encodeSignedVarint(lonE6 - prevLon);
    prevLat = latE6;
    prevLon = lonE6;
  }
  return out;
}

function offsetLat(baseLat: number, northM: number): number {
  return baseLat + northM / 111_111;
}

function stepMotionSamples(
  detector: HazardDetector,
  startMs: number,
  durationMs: number,
  stepMs: number,
  buildEstimate: (tMs: number) => Partial<EstimateSnapshot>,
  match?: MatchSnapshot,
): void {
  for (let t = startMs; t <= startMs + durationMs; t += stepMs) {
    const out = detector.step(
      makeStepInput(t, {
        trigger: 'motion',
        estimate: makeEstimate(buildEstimate(t)),
        match,
      }),
    );
    expect(out).toEqual([]);
  }
}

describe('stop state machine (FR-DET-02, EC-04..06, EC-29, EC-32)', () => {
  it('FR-DET-02 transitions moving -> stopping -> still_dwell -> still_settled and emits STOPPED on motorway in 4 s', () => {
    const detector = createHazardDetector({ nextHzId: makeSeqHzFactory() });
    expect(
      detector.step(makeStepInput(BASE_TIME_MS, { estimate: makeEstimate({ vEstMs: kmh(70) }) })),
    ).toEqual([]);
    expect(detector.state().stopPhase.kind).toBe('moving');

    expect(
      detector.step(
        makeStepInput(BASE_TIME_MS + 1000, {
          estimate: makeEstimate({ vEstMs: kmh(6), aEstMs2: -3.2 }),
        }),
      ),
    ).toEqual([]);
    expect(detector.state().stopPhase.kind).toBe('stopping');

    expect(
      detector.step(
        makeStepInput(BASE_TIME_MS + 2000, {
          estimate: makeEstimate({ vEstMs: kmh(2), aEstMs2: -3.0 }),
        }),
      ),
    ).toEqual([]);
    expect(detector.state().stopPhase.kind).toBe('stopping');

    expect(
      detector.step(
        makeStepInput(BASE_TIME_MS + 3000, {
          estimate: makeEstimate({ vEstMs: kmh(1), aEstMs2: -0.5, still: true }),
        }),
      ),
    ).toEqual([]);
    expect(detector.state().stopPhase.kind).toBe('still_dwell');

    expect(
      detector.step(
        makeStepInput(BASE_TIME_MS + 5000, {
          estimate: makeEstimate({ vEstMs: 0, aEstMs2: 0, still: true }),
        }),
      ),
    ).toEqual([]);
    expect(detector.state().stopPhase.kind).toBe('still_dwell');

    const events = detector.step(
      makeStepInput(BASE_TIME_MS + 6000, {
        estimate: makeEstimate({ vEstMs: 0, aEstMs2: 0, still: true }),
      }),
    );
    expect(events).toHaveLength(1);
    const ev = Event.parse(events[0]);
    expect(ev.type).toBe('STOPPED');
    expect(ev.flags.gradual).toBe(false);
    expect(ev.spdBefore).toBeCloseTo(kmh(70), 5);
    expect(ev.decel).toBeCloseTo(3.2, 5);
    expect(detector.state().stopPhase.kind).toBe('still_settled');
    expect(detector.state().role.kind).toBe('beacon');
  });

  it('FR-DET-02 enforces road-class dwell times (0 s emergency, 3 s trunk, 6 s primary/secondary, 10 s tertiary/unclassified)', () => {
    const cases: ReadonlyArray<{
      cls: RoadClass;
      decel: number;
      expectedDwellMs: number;
      expectedGradual: boolean;
    }> = [
      { cls: 'tertiary', decel: -4.5, expectedDwellMs: 0, expectedGradual: false },
      { cls: 'trunk', decel: -2.5, expectedDwellMs: 3000, expectedGradual: true },
      { cls: 'primary', decel: -2.5, expectedDwellMs: 6000, expectedGradual: false },
      { cls: 'secondary', decel: -1.5, expectedDwellMs: 6000, expectedGradual: true },
      { cls: 'tertiary', decel: -3.0, expectedDwellMs: 10000, expectedGradual: false },
      { cls: 'unclassified', decel: -1.0, expectedDwellMs: 10000, expectedGradual: true },
    ];

    for (const c of cases) {
      const detector = createHazardDetector({ nextHzId: makeSeqHzFactory() });
      const match = makeMatch({ match: makeRoadMatch({ cls: c.cls }) });
      const fixedDecel = c.cls === 'trunk' ? -2.5 : c.decel;
      const expectedGradual = Math.abs(fixedDecel) < config.stop.gradualDecel;

      detector.step(
        makeStepInput(BASE_TIME_MS, {
          match,
          estimate: makeEstimate({ vEstMs: kmh(50), aEstMs2: fixedDecel }),
        }),
      );
      detector.step(
        makeStepInput(BASE_TIME_MS + 1000, {
          match,
          estimate: makeEstimate({ vEstMs: kmh(1), aEstMs2: 0 }),
        }),
      );
      const onStill = detector.step(
        makeStepInput(BASE_TIME_MS + 2000, {
          match,
          estimate: makeEstimate({ vEstMs: 0, aEstMs2: 0, still: true }),
        }),
      );

      if (c.expectedDwellMs === 0) {
        expect(onStill).toHaveLength(1);
        expect(Event.parse(onStill[0]).type).toBe('STOPPED');
      } else {
        expect(onStill).toEqual([]);
        expect(
          detector.step(
            makeStepInput(BASE_TIME_MS + 2000 + c.expectedDwellMs - 500, {
              match,
              estimate: makeEstimate({ vEstMs: 0, aEstMs2: 0, still: true }),
            }),
          ),
        ).toEqual([]);
        const emitted = detector.step(
          makeStepInput(BASE_TIME_MS + 2000 + c.expectedDwellMs, {
            match,
            estimate: makeEstimate({ vEstMs: 0, aEstMs2: 0, still: true }),
          }),
        );
        expect(emitted).toHaveLength(1);
        const parsed = Event.parse(emitted[0]);
        expect(parsed.type).toBe('STOPPED');
        expect(parsed.flags.gradual).toBe(expectedGradual);
      }
    }
  });

  it('FR-DET-02 suppresses STOPPED for crawl (< 25 km/h), low-speed road classes, and expected stop contexts', () => {
    const crawlDetector = createHazardDetector({ nextHzId: makeSeqHzFactory() });
    crawlDetector.step(
      makeStepInput(BASE_TIME_MS, { estimate: makeEstimate({ vEstMs: kmh(20) }) }),
    );
    crawlDetector.step(
      makeStepInput(BASE_TIME_MS + 1000, { estimate: makeEstimate({ vEstMs: kmh(2) }) }),
    );
    crawlDetector.step(
      makeStepInput(BASE_TIME_MS + 2000, { estimate: makeEstimate({ vEstMs: 0 }) }),
    );
    expect(
      crawlDetector.step(
        makeStepInput(BASE_TIME_MS + 12_000, { estimate: makeEstimate({ vEstMs: 0 }) }),
      ),
    ).toEqual([]);
    expect(crawlDetector.state().role.kind).toBe('none');

    for (const cls of ['residential', 'service', 'living_street', 'track'] as const) {
      const d = createHazardDetector({ nextHzId: makeSeqHzFactory() });
      const match = makeMatch({
        match: makeRoadMatch({ cls }),
        stopContext: { expected: false },
      });
      d.step(makeStepInput(BASE_TIME_MS, { match, estimate: makeEstimate({ vEstMs: kmh(40) }) }));
      d.step(
        makeStepInput(BASE_TIME_MS + 1000, { match, estimate: makeEstimate({ vEstMs: kmh(1) }) }),
      );
      d.step(makeStepInput(BASE_TIME_MS + 2000, { match, estimate: makeEstimate({ vEstMs: 0 }) }));
      expect(
        d.step(
          makeStepInput(BASE_TIME_MS + 15_000, { match, estimate: makeEstimate({ vEstMs: 0 }) }),
        ),
      ).toEqual([]);
      expect(d.state().role.kind).toBe('none');
    }

    const expectedReasons: StopContext[] = [
      { expected: true, reason: 'sig', distanceM: 30 },
      { expected: true, reason: 'toll', distanceM: 120 },
      { expected: true, reason: 'fuel', distanceM: 20 },
      { expected: true, reason: 'park', distanceM: 25 },
      { expected: true, reason: 'junc', distanceM: 15 },
      { expected: true, reason: 'rnd', distanceM: 10 },
    ];
    for (const stopContext of expectedReasons) {
      const d = createHazardDetector({ nextHzId: makeSeqHzFactory() });
      const match = makeMatch({ stopContext });
      d.step(makeStepInput(BASE_TIME_MS, { match, estimate: makeEstimate({ vEstMs: kmh(50) }) }));
      d.step(
        makeStepInput(BASE_TIME_MS + 1000, { match, estimate: makeEstimate({ vEstMs: kmh(1) }) }),
      );
      d.step(makeStepInput(BASE_TIME_MS + 2000, { match, estimate: makeEstimate({ vEstMs: 0 }) }));
      expect(
        d.step(
          makeStepInput(BASE_TIME_MS + 15_000, { match, estimate: makeEstimate({ vEstMs: 0 }) }),
        ),
      ).toEqual([]);
      expect(d.state().role.kind).toBe('none');
    }
  });

  it('FR-DET-02 cancels stopping or still_dwell when speed rises above stop.exitKmh (hysteresis)', () => {
    const d1 = createHazardDetector({ nextHzId: makeSeqHzFactory() });
    d1.step(makeStepInput(BASE_TIME_MS, { estimate: makeEstimate({ vEstMs: kmh(60) }) }));
    d1.step(makeStepInput(BASE_TIME_MS + 1000, { estimate: makeEstimate({ vEstMs: kmh(6) }) }));
    expect(d1.state().stopPhase.kind).toBe('stopping');
    d1.step(makeStepInput(BASE_TIME_MS + 2000, { estimate: makeEstimate({ vEstMs: kmh(11) }) }));
    expect(d1.state().stopPhase.kind).toBe('moving');

    const d2 = createHazardDetector({ nextHzId: makeSeqHzFactory() });
    const secondary = makeMatch({ match: makeRoadMatch({ cls: 'secondary' }) });
    d2.step(
      makeStepInput(BASE_TIME_MS, {
        match: secondary,
        estimate: makeEstimate({ vEstMs: kmh(60) }),
      }),
    );
    d2.step(
      makeStepInput(BASE_TIME_MS + 1000, {
        match: secondary,
        estimate: makeEstimate({ vEstMs: kmh(1) }),
      }),
    );
    d2.step(
      makeStepInput(BASE_TIME_MS + 2000, {
        match: secondary,
        estimate: makeEstimate({ vEstMs: 0 }),
      }),
    );
    expect(d2.state().stopPhase.kind).toBe('still_dwell');

    d2.step(
      makeStepInput(BASE_TIME_MS + 3000, {
        match: secondary,
        estimate: makeEstimate({ vEstMs: kmh(12) }),
      }),
    );
    expect(d2.state().stopPhase.kind).toBe('still_dwell');
    const out = d2.step(
      makeStepInput(BASE_TIME_MS + 6000, {
        match: secondary,
        estimate: makeEstimate({ vEstMs: kmh(12) }),
      }),
    );
    expect(out).toEqual([]);
    expect(d2.state().stopPhase.kind).toBe('moving');
  });

  it('EC-04, EC-05, EC-06 emits STOPPED with gradual flag when decel < 2 m/s^2 and suppresses mapped bus stop', () => {
    const highway = createHazardDetector({ nextHzId: makeSeqHzFactory() });
    highway.step(
      makeStepInput(BASE_TIME_MS, {
        estimate: makeEstimate({ vEstMs: kmh(80), aEstMs2: -1.4 }),
      }),
    );
    highway.step(
      makeStepInput(BASE_TIME_MS + 1000, {
        estimate: makeEstimate({ vEstMs: kmh(1), aEstMs2: -1.1 }),
      }),
    );
    highway.step(
      makeStepInput(BASE_TIME_MS + 2000, { estimate: makeEstimate({ vEstMs: 0, aEstMs2: 0 }) }),
    );
    const out = highway.step(
      makeStepInput(BASE_TIME_MS + 5000, { estimate: makeEstimate({ vEstMs: 0, aEstMs2: 0 }) }),
    );
    expect(out).toHaveLength(1);
    const stopped = Event.parse(out[0]);
    expect(stopped.type).toBe('STOPPED');
    expect(stopped.flags.gradual).toBe(true);

    const busStop = createHazardDetector({ nextHzId: makeSeqHzFactory() });
    const busMatch = makeMatch({ stopContext: { expected: true, reason: 'bus', distanceM: 10 } });
    busStop.step(
      makeStepInput(BASE_TIME_MS, {
        match: busMatch,
        estimate: makeEstimate({ vEstMs: kmh(50), aEstMs2: -1.2 }),
      }),
    );
    busStop.step(
      makeStepInput(BASE_TIME_MS + 1000, {
        match: busMatch,
        estimate: makeEstimate({ vEstMs: kmh(1) }),
      }),
    );
    busStop.step(
      makeStepInput(BASE_TIME_MS + 2000, {
        match: busMatch,
        estimate: makeEstimate({ vEstMs: 0 }),
      }),
    );
    expect(
      busStop.step(
        makeStepInput(BASE_TIME_MS + 10_000, {
          match: busMatch,
          estimate: makeEstimate({ vEstMs: 0 }),
        }),
      ),
    ).toEqual([]);
  });

  it('EC-29, EC-32 suppresses STOPPED at a railway level crossing and when unmatched (wrong-way one-way)', () => {
    const xing = createHazardDetector({ nextHzId: makeSeqHzFactory() });
    const xingMatch = makeMatch({ stopContext: { expected: true, reason: 'xing', distanceM: 80 } });
    xing.step(
      makeStepInput(BASE_TIME_MS, {
        match: xingMatch,
        estimate: makeEstimate({ vEstMs: kmh(50) }),
      }),
    );
    xing.step(
      makeStepInput(BASE_TIME_MS + 1000, {
        match: xingMatch,
        estimate: makeEstimate({ vEstMs: kmh(1) }),
      }),
    );
    xing.step(
      makeStepInput(BASE_TIME_MS + 2000, {
        match: xingMatch,
        estimate: makeEstimate({ vEstMs: 0 }),
      }),
    );
    expect(
      xing.step(
        makeStepInput(BASE_TIME_MS + 12_000, {
          match: xingMatch,
          estimate: makeEstimate({ vEstMs: 0 }),
        }),
      ),
    ).toEqual([]);

    const wrongWay = createHazardDetector({ nextHzId: makeSeqHzFactory() });
    const unmatched = makeMatch({ match: null });
    wrongWay.step(
      makeStepInput(BASE_TIME_MS, {
        match: unmatched,
        estimate: makeEstimate({ vEstMs: kmh(50) }),
      }),
    );
    wrongWay.step(
      makeStepInput(BASE_TIME_MS + 1000, {
        match: unmatched,
        estimate: makeEstimate({ vEstMs: kmh(1) }),
      }),
    );
    wrongWay.step(
      makeStepInput(BASE_TIME_MS + 2000, {
        match: unmatched,
        estimate: makeEstimate({ vEstMs: 0 }),
      }),
    );
    expect(
      wrongWay.step(
        makeStepInput(BASE_TIME_MS + 12_000, {
          match: unmatched,
          estimate: makeEstimate({ vEstMs: 0 }),
        }),
      ),
    ).toEqual([]);
  });
});

describe('hard brake (FR-DET-03, EC-08, EC-09)', () => {
  it('FR-DET-03 emits HARD_BRAKE on mounted sustained decel + 3 s GPS speed drop and respects 20 s cooldown', () => {
    const detector = createHazardDetector({ nextHzId: makeSeqHzFactory() });

    stepMotionSamples(detector, BASE_TIME_MS, 500, 100, (t) => ({
      vEstMs: kmh(50) - ((t - BASE_TIME_MS) / 1000) * 4.0,
      aEstMs2: -4.0,
    }));

    const confirmed = detector.step(
      makeStepInput(BASE_TIME_MS + 1500, {
        trigger: 'gps',
        estimate: makeEstimate({ vEstMs: kmh(34), aEstMs2: -4.2 }),
      }),
    );
    expect(confirmed).toHaveLength(1);
    const hb = parseBeaconEvent(confirmed[0]);
    expect(hb.type).toBe('HARD_BRAKE');
    expect(hb.decel).toBeCloseTo(4.2, 5);
    expect(hb.flags.noMount).toBe(false);
    expect(hb.flags.noMotion).toBe(false);
    expect(detector.state().lastHardBrakeAtMs).toBe(BASE_TIME_MS + 1500);

    stepMotionSamples(detector, BASE_TIME_MS + 5000, 500, 100, () => ({
      vEstMs: kmh(45),
      aEstMs2: -4.5,
    }));
    const duringCooldown = detector.step(
      makeStepInput(BASE_TIME_MS + 6000, {
        trigger: 'gps',
        estimate: makeEstimate({ vEstMs: kmh(20), aEstMs2: -4.5 }),
      }),
    );
    expect(duringCooldown).toEqual([]);

    stepMotionSamples(detector, BASE_TIME_MS + 22_000, 500, 100, () => ({
      vEstMs: kmh(55),
      aEstMs2: -4.1,
    }));
    const afterCooldown = detector.step(
      makeStepInput(BASE_TIME_MS + 23_000, {
        trigger: 'gps',
        estimate: makeEstimate({ vEstMs: kmh(30), aEstMs2: -4.1 }),
      }),
    );
    expect(afterCooldown).toHaveLength(1);
    const hb2 = parseBeaconEvent(afterCooldown[0]);
    expect(hb2.type).toBe('HARD_BRAKE');
    expect(hb2.hz).toBe(hb.hz);
    expect(hb2.seq).toBe(hb.seq + 1);
  });

  it('FR-DET-03 reuses hz within 90 s when STOPPED follows HARD_BRAKE, and allocates fresh hz after 90 s', () => {
    const detector = createHazardDetector({ nextHzId: makeSeqHzFactory() });
    stepMotionSamples(detector, BASE_TIME_MS, 500, 100, () => ({
      vEstMs: kmh(45),
      aEstMs2: -4.0,
    }));
    const [hbRaw] = detector.step(
      makeStepInput(BASE_TIME_MS + 1000, {
        trigger: 'gps',
        estimate: makeEstimate({ vEstMs: kmh(28), aEstMs2: -4.0 }),
      }),
    );
    const hb = parseBeaconEvent(hbRaw);

    detector.step(
      makeStepInput(BASE_TIME_MS + 20_000, {
        estimate: makeEstimate({ vEstMs: kmh(2), aEstMs2: -2.5 }),
      }),
    );
    detector.step(
      makeStepInput(BASE_TIME_MS + 21_000, {
        estimate: makeEstimate({ vEstMs: 0, aEstMs2: 0 }),
      }),
    );
    const stoppedEvents = detector.step(
      makeStepInput(BASE_TIME_MS + 24_000, {
        estimate: makeEstimate({ vEstMs: 0, aEstMs2: 0 }),
      }),
    );
    expect(stoppedEvents).toHaveLength(1);
    const stopped = parseBeaconEvent(stoppedEvents[0]);
    expect(stopped.type).toBe('STOPPED');
    expect(stopped.hz).toBe(hb.hz);
    expect(stopped.seq).toBe(hb.seq + 1);

    const detectorExpired = createHazardDetector({ nextHzId: makeSeqHzFactory() });
    stepMotionSamples(detectorExpired, BASE_TIME_MS, 500, 100, () => ({
      vEstMs: kmh(45),
      aEstMs2: -4.0,
    }));
    const [hbOldRaw] = detectorExpired.step(
      makeStepInput(BASE_TIME_MS + 1000, {
        trigger: 'gps',
        estimate: makeEstimate({ vEstMs: kmh(28), aEstMs2: -4.0 }),
      }),
    );
    const hbOld = parseBeaconEvent(hbOldRaw);

    detectorExpired.step(
      makeStepInput(BASE_TIME_MS + 92_000, {
        estimate: makeEstimate({ vEstMs: kmh(40), aEstMs2: 0 }),
      }),
    );
    detectorExpired.step(
      makeStepInput(BASE_TIME_MS + 93_000, {
        estimate: makeEstimate({ vEstMs: kmh(2), aEstMs2: -2.5 }),
      }),
    );
    detectorExpired.step(
      makeStepInput(BASE_TIME_MS + 94_000, {
        estimate: makeEstimate({ vEstMs: 0, aEstMs2: 0 }),
      }),
    );
    const [stoppedNewRaw] = detectorExpired.step(
      makeStepInput(BASE_TIME_MS + 97_000, {
        estimate: makeEstimate({ vEstMs: 0, aEstMs2: 0 }),
      }),
    );
    const stoppedNew = parseBeaconEvent(stoppedNewRaw);
    expect(stoppedNew.hz).not.toBe(hbOld.hz);
    expect(stoppedNew.seq).toBe(0);
  });

  it('FR-DET-03, EC-08 uses speed-only rule (40 -> 20 km/h drop in 3 s) when unmounted or noMotion', () => {
    const unmounted = createHazardDetector({ nextHzId: makeSeqHzFactory() });
    unmounted.step(
      makeStepInput(BASE_TIME_MS, {
        estimate: makeEstimate({
          vEstMs: kmh(45),
          aEstMs2: -2.5,
          mountCalibrated: false,
          mountState: { kind: 'unmounted' },
          speedSource: 'kalman_unmounted',
        }),
      }),
    );
    const out = unmounted.step(
      makeStepInput(BASE_TIME_MS + 2500, {
        estimate: makeEstimate({
          vEstMs: kmh(22),
          aEstMs2: -2.6,
          mountCalibrated: false,
          mountState: { kind: 'unmounted' },
          speedSource: 'kalman_unmounted',
        }),
      }),
    );
    expect(out).toHaveLength(1);
    const ev = Event.parse(out[0]);
    expect(ev.type).toBe('HARD_BRAKE');
    expect(ev.flags.noMount).toBe(true);
    expect(ev.flags.noMotion).toBe(false);

    const noMotion = createHazardDetector({ nextHzId: makeSeqHzFactory() });
    noMotion.step(
      makeStepInput(BASE_TIME_MS, {
        estimate: makeEstimate({
          vEstMs: kmh(38),
          aEstMs2: -3.0,
          hasMotion: false,
          mountCalibrated: false,
          mountState: { kind: 'unmounted' },
          speedSource: 'kalman_gps_only',
        }),
      }),
    );
    expect(
      noMotion.step(
        makeStepInput(BASE_TIME_MS + 2000, {
          estimate: makeEstimate({
            vEstMs: kmh(10),
            aEstMs2: -3.0,
            hasMotion: false,
            mountCalibrated: false,
            mountState: { kind: 'unmounted' },
            speedSource: 'kalman_gps_only',
          }),
        }),
      ),
    ).toEqual([]);
  });

  it('FR-DET-03, EC-09 ignores short pothole spikes (< 0.5 s) and unconfirmed braking without 12 km/h drop', () => {
    const detector = createHazardDetector({ nextHzId: makeSeqHzFactory() });

    stepMotionSamples(detector, BASE_TIME_MS, 300, 100, () => ({
      vEstMs: kmh(35),
      aEstMs2: -5.0,
    }));
    detector.step(
      makeStepInput(BASE_TIME_MS + 400, {
        trigger: 'motion',
        estimate: makeEstimate({ vEstMs: kmh(34), aEstMs2: 0 }),
      }),
    );
    expect(
      detector.step(
        makeStepInput(BASE_TIME_MS + 1000, {
          trigger: 'gps',
          estimate: makeEstimate({ vEstMs: kmh(20), aEstMs2: 0 }),
        }),
      ),
    ).toEqual([]);

    stepMotionSamples(detector, BASE_TIME_MS + 2000, 500, 100, () => ({
      vEstMs: kmh(40),
      aEstMs2: -4.0,
    }));
    expect(
      detector.step(
        makeStepInput(BASE_TIME_MS + 3500, {
          trigger: 'gps',
          estimate: makeEstimate({ vEstMs: kmh(30), aEstMs2: -1.0 }),
        }),
      ),
    ).toEqual([]);
    expect(
      detector.step(
        makeStepInput(BASE_TIME_MS + 6000, {
          trigger: 'gps',
          estimate: makeEstimate({ vEstMs: kmh(15), aEstMs2: -1.0 }),
        }),
      ),
    ).toEqual([]);
  });
});

describe('queue join, queue pos, beacon heartbeat, resume (FR-DET-04..06, FR-TRU-04, EC-17, EC-21)', () => {
  it('FR-DET-04, FR-TRU-04, EC-21 emits QUEUE_JOIN instead of HARD_BRAKE or STOPPED when hazard <= 300 m ahead or recently alerted', () => {
    const aheadDetector = createHazardDetector({ nextHzId: makeSeqHzFactory() });
    const target = makeTarget({ ref: HZ_FAST_A, home: OTHER_GH5, alongPathM: 220 });
    aheadDetector.step(
      makeStepInput(BASE_TIME_MS, {
        knownHazards: [target],
        estimate: makeEstimate({ vEstMs: kmh(50) }),
      }),
    );
    const joinEvents = aheadDetector.step(
      makeStepInput(BASE_TIME_MS + 1000, {
        knownHazards: [target],
        estimate: makeEstimate({ vEstMs: kmh(12), aEstMs2: -2.5 }),
      }),
    );
    expect(joinEvents).toHaveLength(1);
    const qj = Event.parse(joinEvents[0]);
    expect(qj.type).toBe('QUEUE_JOIN');
    expect(qj.hz).toBeNull();
    expect(qj.seq).toBeNull();
    expect(qj.ref).toBe(HZ_FAST_A);
    expect(qj.home).toBe(OTHER_GH5);

    expect(
      aheadDetector.step(
        makeStepInput(BASE_TIME_MS + 2000, {
          knownHazards: [target],
          estimate: makeEstimate({ vEstMs: 0, aEstMs2: 0 }),
        }),
      ),
    ).toEqual([]);
    expect(
      aheadDetector.step(
        makeStepInput(BASE_TIME_MS + 8000, {
          knownHazards: [target],
          estimate: makeEstimate({ vEstMs: 0, aEstMs2: 0 }),
        }),
      ),
    ).toEqual([]);

    const alertedDetector = createHazardDetector({ nextHzId: makeSeqHzFactory() });
    const alertedTarget = makeTarget({
      ref: CLUSTER_B,
      home: OTHER_GH5,
      alongPathM: 520,
      distanceM: 520,
      warnDistM: 400,
      alertedAtMs: BASE_TIME_MS - 10_000,
    });
    stepMotionSamples(
      alertedDetector,
      BASE_TIME_MS,
      500,
      100,
      () => ({ vEstMs: kmh(65), aEstMs2: -4.2 }),
      makeMatch(),
    );
    const brakeJoin = alertedDetector.step(
      makeStepInput(BASE_TIME_MS + 1500, {
        trigger: 'gps',
        knownHazards: [alertedTarget],
        estimate: makeEstimate({ vEstMs: kmh(45), aEstMs2: -4.2 }),
      }),
    );
    expect(brakeJoin).toHaveLength(1);
    const qj2 = Event.parse(brakeJoin[0]);
    expect(qj2.type).toBe('QUEUE_JOIN');
    expect(qj2.ref).toBe(CLUSTER_B);
    expect(qj2.home).toBe(OTHER_GH5);
  });

  it('FR-DET-04 emits QUEUE_POS every 25 m moved or 30 s elapsed while < 15 km/h, and final QUEUE_POS on > 30 km/h for 15 s', () => {
    const detector = createHazardDetector({ nextHzId: makeSeqHzFactory() });
    const target = makeTarget({ ref: CLUSTER_A, home: OTHER_GH5, alongPathM: 180 });
    detector.step(
      makeStepInput(BASE_TIME_MS, {
        knownHazards: [target],
        estimate: makeEstimate({ vEstMs: kmh(40) }),
      }),
    );
    const [join] = detector.step(
      makeStepInput(BASE_TIME_MS + 1000, {
        knownHazards: [target],
        estimate: makeEstimate({ vEstMs: kmh(10) }),
      }),
    );
    expect(Event.parse(join).type).toBe('QUEUE_JOIN');

    expect(
      detector.step(
        makeStepInput(BASE_TIME_MS + 15_000, {
          pos: { ...BASE_POS, lat: offsetLat(BASE_POS.lat, 10) },
          estimate: makeEstimate({ vEstMs: kmh(5) }),
        }),
      ),
    ).toEqual([]);

    const movedPos = { ...BASE_POS, lat: offsetLat(BASE_POS.lat, 28) };
    const byMove = detector.step(
      makeStepInput(BASE_TIME_MS + 20_000, {
        pos: movedPos,
        estimate: makeEstimate({ vEstMs: kmh(8) }),
      }),
    );
    expect(byMove).toHaveLength(1);
    expect(Event.parse(byMove[0]).type).toBe('QUEUE_POS');

    const byTime = detector.step(
      makeStepInput(BASE_TIME_MS + 50_000, {
        pos: movedPos,
        estimate: makeEstimate({ vEstMs: kmh(0) }),
      }),
    );
    expect(byTime).toHaveLength(1);
    expect(Event.parse(byTime[0]).type).toBe('QUEUE_POS');

    expect(
      detector.step(
        makeStepInput(BASE_TIME_MS + 60_000, {
          pos: movedPos,
          estimate: makeEstimate({ vEstMs: kmh(35) }),
        }),
      ),
    ).toEqual([]);
    expect(
      detector.step(
        makeStepInput(BASE_TIME_MS + 70_000, {
          pos: movedPos,
          estimate: makeEstimate({ vEstMs: kmh(35) }),
        }),
      ),
    ).toEqual([]);
    const exitEvents = detector.step(
      makeStepInput(BASE_TIME_MS + 75_000, {
        pos: { ...movedPos, lat: offsetLat(movedPos.lat, 150) },
        estimate: makeEstimate({ vEstMs: kmh(36) }),
      }),
    );
    expect(exitEvents).toHaveLength(1);
    const finalPos = Event.parse(exitEvents[0]);
    expect(finalPos.type).toBe('QUEUE_POS');
    expect(finalPos.spd).toBeCloseTo(kmh(36), 5);
    expect(detector.state().role.kind).toBe('none');
  });

  it('FR-DET-05, EC-17 sends HEARTBEAT every 20 s with the frozen stop point even when the driver walks away', () => {
    const detector = createHazardDetector({ nextHzId: makeSeqHzFactory() });
    const stopPos: Pos = { lat: 28.07121, lon: 77.03452, acc: 4 };
    const stopRoadMatch = makeRoadMatch({ way: 999, sM: 420 });
    const stopMatch = makeMatch({ match: stopRoadMatch });

    detector.step(
      makeStepInput(BASE_TIME_MS, {
        pos: stopPos,
        match: stopMatch,
        estimate: makeEstimate({ vEstMs: kmh(70), aEstMs2: -4.6 }),
      }),
    );
    detector.step(
      makeStepInput(BASE_TIME_MS + 1000, {
        pos: stopPos,
        match: stopMatch,
        estimate: makeEstimate({ vEstMs: kmh(1), aEstMs2: -2.0 }),
      }),
    );
    const [stoppedRaw] = detector.step(
      makeStepInput(BASE_TIME_MS + 2000, {
        pos: stopPos,
        match: stopMatch,
        estimate: makeEstimate({ vEstMs: 0, aEstMs2: 0, still: true }),
      }),
    );
    const stopped = parseBeaconEvent(stoppedRaw);
    expect(stopped.type).toBe('STOPPED');

    const walkedPos: Pos = { lat: 28.0725, lon: 77.0355, acc: 8 };
    const walkedMatch = makeMatch({ match: null });
    expect(
      detector.step(
        makeStepInput(BASE_TIME_MS + 21_000, {
          pos: walkedPos,
          gh5: OTHER_GH5,
          match: walkedMatch,
          estimate: makeEstimate({ vEstMs: kmh(4), aEstMs2: 0 }),
        }),
      ),
    ).toEqual([]);

    const hbEvents = detector.step(
      makeStepInput(BASE_TIME_MS + 22_000, {
        pos: walkedPos,
        gh5: OTHER_GH5,
        match: walkedMatch,
        estimate: makeEstimate({ vEstMs: kmh(4), aEstMs2: 0 }),
      }),
    );
    expect(hbEvents).toHaveLength(1);
    const hb = parseBeaconEvent(hbEvents[0]);
    expect(hb.type).toBe('HEARTBEAT');
    expect(hb.hz).toBe(stopped.hz);
    expect(hb.seq).toBe(stopped.seq + 1);
    expect(hb.pos).toEqual(stopPos);
    expect(hb.road).toEqual({
      way: 999,
      dir: 1,
      cls: 'motorway',
      layer: 0,
      s: 420,
      name: 'Delhi-Mumbai Expressway',
    });
  });

  it('FR-DET-06 emits RESUMED after > 20 km/h for 15 s and retires hz', () => {
    const detector = createHazardDetector({ nextHzId: makeSeqHzFactory() });
    detector.step(
      makeStepInput(BASE_TIME_MS, {
        estimate: makeEstimate({ vEstMs: kmh(60), aEstMs2: -5.0 }),
      }),
    );
    detector.step(
      makeStepInput(BASE_TIME_MS + 1000, {
        estimate: makeEstimate({ vEstMs: kmh(1), aEstMs2: -1.0 }),
      }),
    );
    const [stoppedRaw] = detector.step(
      makeStepInput(BASE_TIME_MS + 2000, {
        estimate: makeEstimate({ vEstMs: 0, aEstMs2: 0 }),
      }),
    );
    const stopped = parseBeaconEvent(stoppedRaw);

    expect(
      detector.step(
        makeStepInput(BASE_TIME_MS + 10_000, { estimate: makeEstimate({ vEstMs: kmh(25) }) }),
      ),
    ).toEqual([]);
    const beforeResume = detector.step(
      makeStepInput(BASE_TIME_MS + 24_000, { estimate: makeEstimate({ vEstMs: kmh(25) }) }),
    );
    expect(beforeResume).toHaveLength(1);
    const hb = parseBeaconEvent(beforeResume[0]);
    expect(hb.type).toBe('HEARTBEAT');
    expect(hb.seq).toBe(stopped.seq + 1);

    const resumedEvents = detector.step(
      makeStepInput(BASE_TIME_MS + 25_000, { estimate: makeEstimate({ vEstMs: kmh(25) }) }),
    );
    expect(resumedEvents).toHaveLength(1);
    const resumed = parseBeaconEvent(resumedEvents[0]);
    expect(resumed.type).toBe('RESUMED');
    expect(resumed.hz).toBe(stopped.hz);
    expect(resumed.seq).toBe(stopped.seq + 2);
    expect(detector.state().role.kind).toBe('none');

    const fastResume = createHazardDetector({ nextHzId: makeSeqHzFactory() });
    fastResume.step(
      makeStepInput(BASE_TIME_MS, {
        estimate: makeEstimate({ vEstMs: kmh(60), aEstMs2: -5.0 }),
      }),
    );
    fastResume.step(
      makeStepInput(BASE_TIME_MS + 1000, {
        estimate: makeEstimate({ vEstMs: kmh(1), aEstMs2: -1.0 }),
      }),
    );
    const [stopped2Raw] = fastResume.step(
      makeStepInput(BASE_TIME_MS + 2000, {
        estimate: makeEstimate({ vEstMs: 0, aEstMs2: 0 }),
      }),
    );
    const stopped2 = parseBeaconEvent(stopped2Raw);
    fastResume.step(
      makeStepInput(BASE_TIME_MS + 3000, { estimate: makeEstimate({ vEstMs: kmh(22) }) }),
    );
    const [resumed2Raw] = fastResume.step(
      makeStepInput(BASE_TIME_MS + 18_000, { estimate: makeEstimate({ vEstMs: kmh(22) }) }),
    );
    const resumed2 = parseBeaconEvent(resumed2Raw);
    expect(resumed2.type).toBe('RESUMED');
    expect(resumed2.hz).toBe(stopped2.hz);
    expect(resumed2.seq).toBe(stopped2.seq + 1);
  });
});

describe('crash, SOS, place merge, test areas, and schema rules (FR-DET-07..09, FR-SIM-10, EC-07)', () => {
  it('FR-DET-07, FR-DET-08, FR-SOS-01 upgrades active beacon on reportCrash with flags.manual and emits SOS_OK/SOS_HELP', () => {
    const detector = createHazardDetector({ nextHzId: makeSeqHzFactory() });
    expect(detector.reportSos(makeSosInput(BASE_TIME_MS, 'SOS_OK'))).toBeNull();

    detector.step(
      makeStepInput(BASE_TIME_MS, {
        estimate: makeEstimate({ vEstMs: kmh(60), aEstMs2: -4.8 }),
      }),
    );
    detector.step(
      makeStepInput(BASE_TIME_MS + 1000, {
        estimate: makeEstimate({ vEstMs: kmh(1), aEstMs2: 0 }),
      }),
    );
    const [stoppedRaw] = detector.step(
      makeStepInput(BASE_TIME_MS + 2000, {
        estimate: makeEstimate({ vEstMs: 0, aEstMs2: 0 }),
      }),
    );
    const stopped = parseBeaconEvent(stoppedRaw);

    const crash = parseBeaconEvent(
      detector.reportCrash(
        makeCrashInput(BASE_TIME_MS + 5000, {
          manual: true,
          match: makeMatch({ match: null }),
        }),
      ),
    );
    expect(crash.type).toBe('CRASH');
    expect(crash.hz).toBe(stopped.hz);
    expect(crash.seq).toBe(stopped.seq + 1);
    expect(crash.road).not.toBeNull();
    if (crash.type === 'CRASH') {
      expect(crash.flags.manual).toBe(true);
    }

    const sosHelpRaw = detector.reportSos(makeSosInput(BASE_TIME_MS + 20_000, 'SOS_HELP'));
    expect(sosHelpRaw).not.toBeNull();
    const sosHelp = parseBeaconEvent(sosHelpRaw);
    expect(sosHelp.type).toBe('SOS_HELP');
    expect(sosHelp.hz).toBe(stopped.hz);
    expect(sosHelp.seq).toBe(crash.seq + 1);
    expect('manual' in sosHelp.flags).toBe(false);

    const standalone = createHazardDetector();
    standalone.step(
      makeStepInput(BASE_TIME_MS, {
        match: makeMatch({ match: makeRoadMatch({ way: 777 }) }),
        estimate: makeEstimate({ vEstMs: kmh(30) }),
      }),
    );
    const crashAfter31s = parseBeaconEvent(
      standalone.reportCrash(
        makeCrashInput(BASE_TIME_MS + 31_000, {
          manual: false,
          match: makeMatch({ match: null }),
        }),
      ),
    );
    expect(Hz.parse(crashAfter31s.hz)).toBe(crashAfter31s.hz);
    expect(crashAfter31s.road).toBeNull();
    if (crashAfter31s.type === 'CRASH') {
      expect(crashAfter31s.flags.manual).toBe(false);
    }

    const sosOk = parseBeaconEvent(
      standalone.reportSos(makeSosInput(BASE_TIME_MS + 35_000, 'SOS_OK')),
    );
    expect(sosOk.type).toBe('SOS_OK');
    expect(sosOk.hz).toBe(crashAfter31s.hz);
    expect(sosOk.seq).toBe(1);

    standalone.reset();
    expect(standalone.state()).toEqual({
      stopPhase: { kind: 'moving' },
      role: { kind: 'none' },
      lastHardBrakeAtMs: null,
      lastMatchWithin30s: null,
    });
  });

  it('FR-DET-08, EC-07 merges beacon ref and home from known cluster within 150 m along look-ahead path (Q40)', () => {
    const detector = createHazardDetector({ nextHzId: makeSeqHzFactory() });
    const splitWayBehindCluster = makeTarget({
      ref: CLUSTER_A,
      home: OTHER_GH5,
      way: 555_000,
      alongPathM: -80,
      distanceM: 80,
    });
    const offPathCluster = makeTarget({
      ref: CLUSTER_B,
      home: 'ttnfz',
      way: 888_000,
      alongPathM: null,
      distanceM: 40,
    });

    detector.step(
      makeStepInput(BASE_TIME_MS, {
        gh5: BASE_GH5,
        knownHazards: [offPathCluster, splitWayBehindCluster],
        estimate: makeEstimate({ vEstMs: kmh(60), aEstMs2: -4.8 }),
      }),
    );
    detector.step(
      makeStepInput(BASE_TIME_MS + 1000, {
        gh5: BASE_GH5,
        knownHazards: [offPathCluster, splitWayBehindCluster],
        estimate: makeEstimate({ vEstMs: kmh(1), aEstMs2: 0 }),
      }),
    );
    const [stoppedRaw] = detector.step(
      makeStepInput(BASE_TIME_MS + 2000, {
        gh5: BASE_GH5,
        knownHazards: [offPathCluster, splitWayBehindCluster],
        estimate: makeEstimate({ vEstMs: 0, aEstMs2: 0 }),
      }),
    );
    const stopped = parseBeaconEvent(stoppedRaw);
    expect(stopped.ref).toBe(CLUSTER_A);
    expect(stopped.home).toBe(OTHER_GH5);
    expect(stopped.gh5).toBe(BASE_GH5);

    const crashDetector = createHazardDetector({ nextHzId: makeSeqHzFactory() });
    const splitWayAheadCluster = makeTarget({
      ref: CLUSTER_A,
      home: OTHER_GH5,
      way: 555_000,
      alongPathM: 140,
      distanceM: 140,
    });
    const crash = parseBeaconEvent(
      crashDetector.reportCrash(
        makeCrashInput(BASE_TIME_MS, {
          gh5: BASE_GH5,
          knownHazards: [offPathCluster, splitWayAheadCluster],
        }),
      ),
    );
    expect(crash.ref).toBe(CLUSTER_A);
    expect(crash.home).toBe(OTHER_GH5);
    expect(crash.gh5).toBe(BASE_GH5);
  });

  it('FR-SIM-10, FR-DET-09 applies test-area thresholds (15 km/h stop, 20 km/h brake, secondary dwell) and runs offline', () => {
    const detector = createHazardDetector({ nextHzId: makeSeqHzFactory() });
    const testMatch = makeMatch({
      match: makeRoadMatch({ cls: 'residential' }),
      inTestArea: true,
      effectiveCls: 'secondary',
      stopContext: { expected: false },
    });

    stepMotionSamples(
      detector,
      BASE_TIME_MS,
      500,
      100,
      () => ({ vEstMs: kmh(22), aEstMs2: -3.8 }),
      testMatch,
    );
    const hbEvents = detector.step(
      makeStepInput(BASE_TIME_MS + 1000, {
        trigger: 'gps',
        match: testMatch,
        estimate: makeEstimate({ vEstMs: kmh(9), aEstMs2: -3.8 }),
      }),
    );
    expect(hbEvents).toHaveLength(1);
    const hb = Event.parse(hbEvents[0]);
    expect(hb.type).toBe('HARD_BRAKE');
    expect(hb.flags.test).toBe(true);

    detector.step(
      makeStepInput(BASE_TIME_MS + 30_000, {
        match: testMatch,
        estimate: makeEstimate({ vEstMs: kmh(17), aEstMs2: 0 }),
      }),
    );
    detector.step(
      makeStepInput(BASE_TIME_MS + 31_000, {
        match: testMatch,
        estimate: makeEstimate({ vEstMs: kmh(1), aEstMs2: -1.5 }),
      }),
    );
    detector.step(
      makeStepInput(BASE_TIME_MS + 32_000, {
        match: testMatch,
        estimate: makeEstimate({ vEstMs: 0, aEstMs2: 0 }),
      }),
    );
    expect(
      detector.step(
        makeStepInput(BASE_TIME_MS + 37_000, {
          match: testMatch,
          estimate: makeEstimate({ vEstMs: 0, aEstMs2: 0 }),
        }),
      ),
    ).toEqual([]);
    const stoppedEvents = detector.step(
      makeStepInput(BASE_TIME_MS + 38_000, {
        match: testMatch,
        estimate: makeEstimate({ vEstMs: 0, aEstMs2: 0 }),
      }),
    );
    expect(stoppedEvents).toHaveLength(1);
    const stopped = Event.parse(stoppedEvents[0]);
    expect(stopped.type).toBe('STOPPED');
    expect(stopped.flags.test).toBe(true);
    expect(stopped.flags.gradual).toBe(true);
  });

  it('NFR-14, FR-DET-08, FR-TRU-04 property invariant: all emitted events validate against Event, never carry did, and queueAhead suppresses STOPPED/HARD_BRAKE', () => {
    const profileArb = fc.constantFrom<VehicleProfile>('CAR', 'HEAVY');
    const roadClassArb = fc.constantFrom<RoadClass>(...ROAD_CLASSES);
    const stepArb = fc.record({
      dtMs: fc.integer({ min: 500, max: 5000 }),
      vKmh: fc.double({ min: 0, max: 110, noNaN: true }),
      aMs2: fc.double({ min: -7, max: 3, noNaN: true }),
      hasMatch: fc.boolean(),
      expectedStop: fc.boolean(),
      cls: roadClassArb,
      inTestArea: fc.boolean(),
      mountCalibrated: fc.boolean(),
      hasMotion: fc.boolean(),
      queueAhead: fc.boolean(),
      trigger: fc.constantFrom<'motion' | 'gps'>('motion', 'gps'),
    });

    void fc.assert(
      fc.property(
        profileArb,
        fc.array(stepArb, { minLength: 5, maxLength: 35 }),
        (profile, steps) => {
          const detector = createHazardDetector();
          let nowMs = BASE_TIME_MS;

          for (const s of steps) {
            nowMs += s.dtMs;
            const match = makeMatch({
              match: s.hasMatch ? makeRoadMatch({ cls: s.cls }) : null,
              inTestArea: s.inTestArea,
              stopContext: s.hasMatch
                ? s.expectedStop
                  ? { expected: true, reason: 'sig', distanceM: 20 }
                  : { expected: false }
                : { expected: true, reason: 'off_road' },
            });
            const knownHazards = s.queueAhead
              ? [makeTarget({ ref: CLUSTER_A, home: OTHER_GH5, alongPathM: 120 })]
              : [];

            const emitted = detector.step(
              makeStepInput(nowMs, {
                profile,
                match,
                knownHazards,
                trigger: s.trigger,
                estimate: makeEstimate({
                  vEstMs: kmh(s.vKmh),
                  aEstMs2: s.aMs2,
                  mountCalibrated: s.mountCalibrated,
                  hasMotion: s.hasMotion,
                }),
              }),
            );

            for (const ev of emitted) {
              const parsed = Event.parse(ev);
              expect('did' in parsed).toBe(false);
              if (parsed.type !== 'CRASH') {
                expect('manual' in parsed.flags).toBe(false);
              }
              if (parsed.hz !== null) {
                expect(Hz.parse(parsed.hz)).toBe(parsed.hz);
              }
              if (
                parsed.ref !== null &&
                parsed.type !== 'QUEUE_JOIN' &&
                parsed.type !== 'QUEUE_POS'
              ) {
                expect(ClusterId.parse(parsed.ref)).toBe(parsed.ref);
              }
              if (s.queueAhead && s.trigger === 'gps') {
                expect(parsed.type).not.toBe('HARD_BRAKE');
              }
            }
          }
        },
      ),
      { numRuns: 75 },
    );
  });

  it('FR-DET-02, FR-DET-08 integrates createSpeedEstimator + createGreedyMatcher -> createHazardDetector cleanly', () => {
    const estimator = createSpeedEstimator();
    const tile: RoadTile = {
      v: 1,
      gh5: BASE_GH5,
      built: '2026-12-18T00:00:00.000Z',
      osm: '2026-12-18T00:00:00.000Z',
      ways: [
        {
          id: 9001,
          c: 0,
          lnk: 0,
          o: 1,
          l: 0,
          b: 0,
          t: 0,
          ms: 100,
          n: 'NH 48',
          g: encodePolyline6([
            { lat: BASE_POS.lat - 0.001, lon: BASE_POS.lon },
            { lat: BASE_POS.lat + 0.005, lon: BASE_POS.lon },
          ]),
          nx: [],
          pv: [],
        },
      ],
      stops: [],
    };
    const matcher = createGreedyMatcher({ tiles: [tile] });
    const detector = createHazardDetector({ nextHzId: makeSeqHzFactory() });
    estimator.setMotionUnavailable();

    let emittedStopped: Event | null = null;
    for (let sec = 0; sec <= 12; sec += 1) {
      const nowMs = BASE_TIME_MS + sec * 1000;
      const speedMs = sec <= 3 ? kmh(65) : sec <= 5 ? kmh(10) : 0;
      const lat = BASE_POS.lat + Math.min(sec, 4) * 0.0001;
      const est = estimator.pushGps({
        lat,
        lon: BASE_POS.lon,
        accM: 5,
        speedMs,
        headingDeg: 0,
        tMs: nowMs,
      });
      const match = matcher.matchFix({
        lat,
        lon: BASE_POS.lon,
        accM: 5,
        speedMs: est.vEstMs,
        headingDeg: est.headingDeg,
        tMs: nowMs,
      });
      const out = detector.step({
        nowMs,
        gh5: BASE_GH5,
        pos: { lat, lon: BASE_POS.lon, acc: 5 },
        estimate: est,
        match,
        knownHazards: [],
        profile: 'CAR',
        fogMode: false,
        sim: false,
        appVersion: '1.0.0',
        trigger: 'gps',
      });
      if (out[0] !== undefined) {
        emittedStopped = Event.parse(out[0]);
      }
    }

    expect(emittedStopped).not.toBeNull();
    expect(emittedStopped?.type).toBe('STOPPED');
  });

  it('FR-DET-03, FR-DET-04 ignores own echoed hazard id or C-{hz} when checking queueAhead', () => {
    const detector = createHazardDetector({ nextHzId: makeSeqHzFactory() });
    stepMotionSamples(detector, BASE_TIME_MS, 500, 100, () => ({
      vEstMs: kmh(45),
      aEstMs2: -4.0,
    }));
    const [hbRaw] = detector.step(
      makeStepInput(BASE_TIME_MS + 1000, {
        trigger: 'gps',
        estimate: makeEstimate({ vEstMs: kmh(28), aEstMs2: -4.0 }),
      }),
    );
    const hb = parseBeaconEvent(hbRaw);

    const ownEcho: KnownHazardTarget = makeTarget({
      ref: `C-${hb.hz}`,
      home: BASE_GH5,
      alongPathM: 10,
      distanceM: 10,
    });
    detector.step(
      makeStepInput(BASE_TIME_MS + 2000, {
        knownHazards: [ownEcho],
        estimate: makeEstimate({ vEstMs: kmh(10), aEstMs2: -2.0 }),
      }),
    );
    detector.step(
      makeStepInput(BASE_TIME_MS + 3000, {
        knownHazards: [ownEcho],
        estimate: makeEstimate({ vEstMs: kmh(1), aEstMs2: -1.0 }),
      }),
    );
    detector.step(
      makeStepInput(BASE_TIME_MS + 4000, {
        knownHazards: [ownEcho],
        estimate: makeEstimate({ vEstMs: 0, aEstMs2: 0 }),
      }),
    );
    const stoppedOut = detector.step(
      makeStepInput(BASE_TIME_MS + 7000, {
        knownHazards: [ownEcho],
        estimate: makeEstimate({ vEstMs: 0, aEstMs2: 0 }),
      }),
    );
    expect(stoppedOut).toHaveLength(1);
    const stopped = parseBeaconEvent(stoppedOut[0]);
    expect(stopped.type).toBe('STOPPED');
    expect(stopped.hz).toBe(hb.hz);
    expect(stopped.seq).toBe(hb.seq + 1);
  });
});
