import {
  EventRef,
  Hz,
  Pos,
  config,
  type AlertLevel,
  type Event,
  type Gh5,
  type VehicleProfile,
} from '@kohra/core/contracts';
import { createHazardDetector } from '@kohra/core/detect';
import { createSpeedEstimator } from '@kohra/core/estimate';
import { createGreedyMatcher, type MatchSnapshot, type TestAreaBox } from '@kohra/core/match';
import {
  evaluateRelevance,
  pickAlertCandidate,
  stepAlertSchedule,
  type AlertScheduleState,
} from '@kohra/core/relevance';
import { encodeGh5, neighbors9 } from './geohash';
import { ReplayHazards } from './hazards';
import { loadTiles } from './tiles';
import { sortSamples, type RawGpsFix, type TraceSample } from './trace';

const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const EMPTY_MATCH: MatchSnapshot = {
  match: null,
  path: null,
  stopContext: { expected: false },
  inTestArea: false,
  effectiveCls: null,
  hasTileCoverage: false,
};

export interface NomapFix {
  readonly tMs: number;
  readonly lat: number;
  readonly lon: number;
  readonly gh5: Gh5;
}

export interface ReplayOptions {
  readonly tilesDir: string;
  readonly testAreas?: readonly TestAreaBox[];
  readonly testAreasEnabled?: boolean;
  readonly profile?: VehicleProfile;
  readonly fogMode?: boolean;
  readonly appVersion?: string;
}

export interface ReplayResult {
  readonly events: readonly Event[];
  readonly nomap: readonly NomapFix[];
  readonly counts: Readonly<Record<string, number>>;
  readonly hadStoppedOrHardBrake: boolean;
}

function makeDeterministicHzFactory(): (nowMs: number) => ReturnType<typeof Hz.parse> {
  let counter = 0;
  return (nowMs: number) => {
    let time = '';
    let t = Math.max(0, Math.floor(nowMs));
    for (let i = 0; i < 10; i += 1) {
      time = (CROCKFORD[t % 32] ?? '0') + time;
      t = Math.floor(t / 32);
    }
    counter += 1;
    let rand = '';
    let n = counter;
    for (let i = 0; i < 16; i += 1) {
      rand = (CROCKFORD[n % 32] ?? '0') + rand;
      n = Math.floor(n / 32);
    }
    return Hz.parse(time + rand);
  };
}

function collectCells(samples: readonly TraceSample[]): readonly Gh5[] {
  const cells = new Set<Gh5>();
  for (const sample of samples) {
    if (sample.kind !== 'gps') continue;
    const gh5 = encodeGh5(sample.data.lat, sample.data.lon);
    for (const cell of neighbors9(gh5)) cells.add(cell);
  }
  return [...cells];
}

function countEvents(events: readonly Event[]): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const event of events) {
    counts[event.type] = (counts[event.type] ?? 0) + 1;
  }
  return counts;
}

/**
 * Replays a recorded drive through the same estimator, matcher and detector as Drive.
 * Detectors read the estimate snapshot; matcher speed is `est.vEstMs`, never raw GPS speed.
 */
export function replayTrace(samples: readonly TraceSample[], options: ReplayOptions): ReplayResult {
  const ordered = sortSamples(samples);
  const tiles = loadTiles(options.tilesDir, collectCells(ordered));
  const estimator = createSpeedEstimator(config);
  const matcher = createGreedyMatcher({
    tiles,
    testAreas: options.testAreas ?? [],
    testAreasEnabled: options.testAreasEnabled ?? true,
    cfg: config,
  });
  const detector = createHazardDetector({
    cfg: config,
    nextHzId: makeDeterministicHzFactory(),
  });
  const hazards = new ReplayHazards();

  const hasMotion = ordered.some((sample) => sample.kind === 'motion');
  if (hasMotion) {
    estimator.skipMountCheck();
  } else {
    estimator.setMotionUnavailable();
  }

  const profile = options.profile ?? 'CAR';
  const fogMode = options.fogMode ?? true;
  const appVersion = options.appVersion ?? 'replay-report';

  let lastPos: Pos | null = null;
  let currentGh5: Gh5 | null = null;
  let lastMatch: MatchSnapshot = EMPTY_MATCH;
  let lastSim = false;
  let lastSpeedMs = 0;
  const alerted = new Map<EventRef, AlertScheduleState>();
  const events: Event[] = [];
  const nomap: NomapFix[] = [];

  const noteAlerts = (nowMs: number, match: MatchSnapshot): void => {
    const path = match.path;
    const index = match.hasTileCoverage ? matcher.index() : null;
    const candidates: Array<{ ref: EventRef; lvl: AlertLevel; alongM: number }> = [];
    for (const place of hazards.places(nowMs)) {
      const oneway = place.way !== null && index ? index.oneWayOf(place.way) : null;
      const decision = evaluateRelevance({
        target: {
          lat: place.lat,
          lon: place.lon,
          way: place.way,
          dir: place.dir,
          layer: place.layer,
          cls: place.cls,
          hdg: place.hdg,
          lvl: place.lvl,
          oneway,
        },
        path,
        index,
        speedMs: lastSpeedMs,
        profile,
        inTestArea: match.inTestArea,
      });
      if (decision.relevant && decision.alongM !== null) {
        candidates.push({
          ref: EventRef.parse(place.ref),
          lvl: place.lvl,
          alongM: decision.alongM,
        });
      }
    }
    const best = pickAlertCandidate(candidates);
    if (!best) return;
    const prev = alerted.get(best.ref) ?? null;
    const scheduled = stepAlertSchedule(prev, Math.max(0, best.alongM), nowMs);
    alerted.set(best.ref, scheduled.next);
  };

  const stepDetector = (
    nowMs: number,
    gh5: Gh5,
    pos: Pos,
    estimate: ReturnType<typeof estimator.snapshot>,
    match: MatchSnapshot,
    sim: boolean,
    trigger: 'gps' | 'motion',
  ): void => {
    lastSpeedMs = estimate.vEstMs;
    noteAlerts(nowMs, match);
    const emitted = detector.step({
      nowMs,
      gh5,
      pos,
      estimate,
      match,
      knownHazards: hazards.targets(nowMs, pos, match, matcher, estimate.vEstMs, profile, (ref) => {
        const parsed = EventRef.safeParse(ref);
        if (!parsed.success) return null;
        return alerted.get(parsed.data)?.lastVoiceAtMs ?? null;
      }),
      profile,
      fogMode,
      sim,
      appVersion,
      trigger,
    });
    events.push(...emitted);
  };

  const handleGps = (rawFix: RawGpsFix): void => {
    const position = Pos.safeParse({ lat: rawFix.lat, lon: rawFix.lon, acc: rawFix.accM });
    if (!position.success) return;
    const pos = position.data;
    lastPos = pos;
    lastSim = Boolean(rawFix.sim);

    const est = estimator.pushGps({
      lat: rawFix.lat,
      lon: rawFix.lon,
      accM: rawFix.accM,
      speedMs: rawFix.speedMs,
      headingDeg: rawFix.headingDeg,
      tMs: rawFix.tMs,
    });

    const matchSnap = matcher.matchFix({
      lat: rawFix.lat,
      lon: rawFix.lon,
      accM: rawFix.accM,
      speedMs: est.vEstMs,
      headingDeg: est.headingDeg ?? rawFix.headingDeg,
      tMs: rawFix.tMs,
    });
    lastMatch = matchSnap;

    const gh5 = encodeGh5(rawFix.lat, rawFix.lon);
    currentGh5 = gh5;
    if (!matchSnap.hasTileCoverage) {
      nomap.push({ tMs: rawFix.tMs, lat: rawFix.lat, lon: rawFix.lon, gh5 });
    }

    stepDetector(rawFix.tMs, gh5, pos, est, matchSnap, lastSim, 'gps');
  };

  const handleMotion = (sample: Extract<TraceSample, { kind: 'motion' }>['data']): void => {
    const est = estimator.pushMotion(sample);
    if (currentGh5 === null || lastPos === null) return;
    stepDetector(sample.tMs, currentGh5, lastPos, est, lastMatch, lastSim, 'motion');
  };

  for (const sample of ordered) {
    if (sample.kind === 'hz') hazards.applyHz(sample.data);
    else if (sample.kind === 'state') hazards.applyState(sample.data);
    else if (sample.kind === 'gps') handleGps(sample.data);
    else handleMotion(sample.data);
  }

  return {
    events,
    nomap,
    counts: countEvents(events),
    hadStoppedOrHardBrake: events.some(
      (event) => event.type === 'STOPPED' || event.type === 'HARD_BRAKE',
    ),
  };
}
