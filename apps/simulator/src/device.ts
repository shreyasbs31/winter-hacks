import {
  Ack,
  Event,
  HzPayload,
  TileState,
  config,
  tileFilters,
  AlertLevel,
  type ClusterId,
  type EventRef,
  Gh5,
  type Hz,
  type RoadTile,
  type TileCluster,
  type VehicleProfile,
} from '@kohra/core/contracts';
import {
  createHazardDetector,
  type HazardDetector,
  type KnownHazardTarget,
} from '@kohra/core/detect';
import { createSpeedEstimator, type SpeedEstimator } from '@kohra/core/estimate';
import { createGreedyMatcher, type MatchSnapshot, type RoadMatcher } from '@kohra/core/match';
import {
  evaluateRelevance,
  isPlaceExpired,
  pickAlertCandidate,
  shouldMergeIntoPlace,
  stepAlertSchedule,
  stepFogHysteresis,
  warningDistanceM,
  type AlertScheduleState,
  type FogHysteresisState,
  type MergePoint,
} from '@kohra/core/relevance';
import { levelOf, type PlaceBeacon } from '@kohra/core/severity';
import { encodeGh5, neighbors9 } from './geo';
import { simHz } from './ids';
import { calibrationPlan, gpsFix, motionSample } from './sensors';
import type { Rng } from './rng';

const APP_VERSION = 'sim-0.1.0';

interface HeldFast {
  readonly id: Hz;
  readonly home: Gh5;
  readonly type: 'HARD_BRAKE' | 'STOPPED' | 'CRASH' | 'TEAM';
  readonly gradual: boolean;
  readonly lat: number;
  readonly lon: number;
  readonly way: number | null;
  readonly dir: 1 | -1 | null;
  readonly layer: number | null;
  readonly cls: TileCluster['road']['cls'] | null;
  readonly hdg: number | null;
  readonly eventTMs: number;
  readonly receivedAtMs: number;
  readonly expiresAtMs: number;
}

interface HeldCluster {
  readonly cluster: TileCluster;
  readonly home: Gh5;
  readonly receivedAtMs: number;
}

interface Place {
  readonly ref: EventRef;
  readonly home: Gh5;
  readonly lvl: AlertLevel;
  readonly lat: number;
  readonly lon: number;
  readonly way: number | null;
  readonly dir: 1 | -1 | null;
  readonly layer: number | null;
  readonly cls: TileCluster['road']['cls'] | null;
  readonly hdg: number | null;
  readonly eventTMs: number;
  readonly receivedAtMs: number;
  readonly expiresAtMs: number;
  readonly hzs: readonly Hz[];
  readonly tailLat: number;
  readonly tailLon: number;
  readonly source: 'fast' | 'state';
}

export interface DeviceAlert {
  readonly ref: EventRef;
  readonly distM: number;
  readonly tailLat: number;
  readonly tailLon: number;
  readonly lvl: AlertLevel;
  readonly eventTMs: number;
  readonly receivedAtMs: number;
  readonly playAtMs: number;
}

export interface VirtualDevice {
  readonly vehicleIndex: number;
  readonly profile: VehicleProfile;
  calibrate(t0Ms: number, lat: number, lon: number, headingDeg: number, rng: Rng): number;
  pushMotion(tMs: number, accelMs2: number, still: boolean): void;
  pushGps(opts: {
    readonly lat: number;
    readonly lon: number;
    readonly speedMs: number;
    readonly headingDeg: number;
    readonly tMs: number;
    readonly rng: Rng;
    readonly visibilityM: number;
  }): {
    readonly events: readonly Event[];
    readonly alert: DeviceAlert | null;
    readonly ack: Ack | null;
  };
  onHz(payload: unknown, rxMs: number): void;
  onState(payload: unknown, rxMs: number): void;
  subscribeFilters(lat: number, lon: number): string[];
  coversTile(gh5: Gh5): boolean;
  match(): MatchSnapshot;
  estimateSpeedMs(): number;
  currentAlert(): DeviceAlert | null;
}

function fastExpiry(type: HeldFast['type'], t: number): number {
  if (type === 'HARD_BRAKE') return t + config.ttl.amberS * 1000;
  if (type === 'CRASH') return t + config.ttl.crashS * 1000;
  return t + config.ttl.redS * 1000;
}

export function createVirtualDevice(opts: {
  readonly vehicleIndex: number;
  readonly profile: VehicleProfile;
  readonly tiles: readonly RoadTile[];
  readonly seed: number;
  readonly stage?: string;
}): VirtualDevice {
  const stage = opts.stage ?? 'local';
  const estimator: SpeedEstimator = createSpeedEstimator(config);
  const matcher: RoadMatcher = createGreedyMatcher({
    tiles: opts.tiles,
    testAreasEnabled: false,
  });
  let hzCounter = 0;
  const detector: HazardDetector = createHazardDetector({
    cfg: config,
    nextHzId: () => {
      hzCounter += 1;
      return simHz(opts.seed, opts.vehicleIndex, hzCounter);
    },
  });

  const heldFast = new Map<Hz, HeldFast>();
  const heldClusters = new Map<ClusterId, HeldCluster>();
  const tileSeqs = new Map<Gh5, number>();
  const alerted = new Map<EventRef, AlertScheduleState>();
  let fog: FogHysteresisState = { fogMode: true, clearSinceMs: null };
  let lastMatch: MatchSnapshot = matcher.current();
  let lastPos: { lat: number; lon: number; acc: number } | null = null;
  let lastGh5: Gh5 | null = null;
  let lastSpeedMs = 0;
  let lastAlert: DeviceAlert | null = null;

  const mergeFastIntoPlace = (
    existing: Place,
    hz: Hz,
    hazard: HeldFast,
    fastHazards: ReadonlyMap<Hz, HeldFast>,
    nowMs: number,
  ): Place => {
    const hzs = existing.hzs.includes(hz) ? existing.hzs : [...existing.hzs, hz];
    const beacons: PlaceBeacon[] = [];
    for (const id of hzs) {
      const held = fastHazards.get(id);
      if (held !== undefined && !isPlaceExpired(nowMs, held.expiresAtMs)) {
        beacons.push({
          kind: held.type,
          gradual: held.gradual,
          device: held.id,
          expires: held.expiresAtMs,
        });
      }
    }
    if (beacons.length === hzs.length && beacons.length > 0) {
      const place = levelOf({ beacons, queue: [] }, nowMs);
      if (place !== null) return { ...existing, hzs, lvl: place.lvl };
    }
    const incoming = levelOf({ kind: hazard.type, gradual: hazard.gradual });
    const rank = (lvl: AlertLevel): number => AlertLevel.options.indexOf(lvl);
    if (rank(incoming) > rank(existing.lvl)) {
      return { ...existing, hzs, lvl: incoming };
    }
    return { ...existing, hzs };
  };

  const knownHazards = (nowMs: number): KnownHazardTarget[] => {
    const out: KnownHazardTarget[] = [];
    const path = lastMatch.path;
    const index = matcher.index();
    for (const [, entry] of heldClusters) {
      const c = entry.cluster;
      if (c.expires <= nowMs || c.state !== 'ACTIVE') continue;
      const proj = path ? index.projectOnPath(path, c.tail) : null;
      const alertInfo = alerted.get(c.id);
      out.push({
        ref: c.id,
        home: entry.home,
        lvl: c.lvl,
        head: { lat: c.head.lat, lon: c.head.lon },
        tail: { lat: c.tail.lat, lon: c.tail.lon },
        way: c.tail.way,
        dir: c.tail.dir,
        layer: c.tail.layer,
        alongPathM: proj ? proj.alongM : null,
        distanceM: proj ? proj.alongM : null,
        warnDistM: warningDistanceM(lastSpeedMs, opts.profile, c.lvl),
        alertedAtMs: alertInfo ? alertInfo.lastVoiceAtMs : null,
      });
    }
    const clusteredHz = new Set<string>();
    for (const [, entry] of heldClusters) {
      for (const memberHz of entry.cluster.hzs) clusteredHz.add(memberHz);
    }
    for (const [, fast] of heldFast) {
      if (fast.expiresAtMs <= nowMs || clusteredHz.has(fast.id)) continue;
      const lvl = levelOf({ kind: fast.type, gradual: fast.gradual });
      const pos = { lat: fast.lat, lon: fast.lon };
      const proj = path ? index.projectOnPath(path, pos) : null;
      const alertInfo = alerted.get(fast.id);
      out.push({
        ref: fast.id,
        home: fast.home,
        lvl,
        head: pos,
        tail: pos,
        way: fast.way,
        dir: fast.dir,
        layer: fast.layer,
        alongPathM: proj ? proj.alongM : null,
        distanceM: proj ? proj.alongM : null,
        warnDistM: warningDistanceM(lastSpeedMs, opts.profile, lvl),
        alertedAtMs: alertInfo ? alertInfo.lastVoiceAtMs : null,
      });
    }
    return out;
  };

  const placesNow = (nowMs: number, ownHz: Hz | null): Place[] => {
    const places: Place[] = [];
    for (const [, entry] of heldClusters) {
      const c = entry.cluster;
      if (ownHz && c.hzs.includes(ownHz)) continue;
      if (c.state !== 'ACTIVE') continue;
      if (isPlaceExpired(nowMs, c.expires)) continue;
      places.push({
        ref: c.id,
        home: entry.home,
        lvl: c.lvl,
        lat: c.tail.lat,
        lon: c.tail.lon,
        way: c.tail.way,
        dir: c.tail.dir,
        layer: c.tail.layer,
        cls: c.road.cls,
        hdg: null,
        eventTMs: c.updated,
        receivedAtMs: entry.receivedAtMs,
        expiresAtMs: c.expires,
        hzs: c.hzs,
        tailLat: c.tail.lat,
        tailLon: c.tail.lon,
        source: 'state',
      });
    }
    const path = lastMatch.path;
    const index = matcher.index();
    for (const [hz, fh] of heldFast) {
      if (ownHz && hz === ownHz) continue;
      if (isPlaceExpired(nowMs, fh.expiresAtMs)) continue;
      const hazardPoint: MergePoint = {
        lat: fh.lat,
        lon: fh.lon,
        way: fh.way,
        dir: fh.dir,
        layer: fh.layer,
      };
      const mergedIndex = places.findIndex((p) =>
        shouldMergeIntoPlace({
          clusterHzs: p.hzs,
          hazardId: hz,
          clusterPoints: [{ lat: p.lat, lon: p.lon, way: p.way, dir: p.dir, layer: p.layer }],
          hazard: hazardPoint,
          path,
          index,
        }),
      );
      const lvl = levelOf({ kind: fh.type, gradual: fh.gradual });
      if (mergedIndex >= 0) {
        const existing = places[mergedIndex];
        if (existing) {
          places[mergedIndex] = mergeFastIntoPlace(existing, hz, fh, heldFast, nowMs);
        }
        continue;
      }
      places.push({
        ref: hz,
        home: fh.home,
        lvl,
        lat: fh.lat,
        lon: fh.lon,
        way: fh.way,
        dir: fh.dir,
        layer: fh.layer,
        cls: fh.cls,
        hdg: fh.hdg,
        eventTMs: fh.eventTMs,
        receivedAtMs: fh.receivedAtMs,
        expiresAtMs: fh.expiresAtMs,
        hzs: [hz],
        tailLat: fh.lat,
        tailLon: fh.lon,
        source: 'fast',
      });
    }
    return places;
  };

  const evaluate = (
    nowMs: number,
    gh5: Gh5,
    visibilityM: number,
  ): { alert: DeviceAlert | null; ack: Ack | null } => {
    fog = stepFogHysteresis(fog, visibilityM, nowMs);
    const path = lastMatch.path;
    const index = lastMatch.hasTileCoverage ? matcher.index() : null;
    const role = detector.state().role;
    const ownHz = role.kind === 'beacon' ? role.hz : null;
    const candidates: Array<Place & { alongM: number }> = [];
    for (const place of placesNow(nowMs, ownHz)) {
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
        profile: opts.profile,
        inTestArea: lastMatch.inTestArea,
      });
      if (decision.relevant && decision.alongM !== null) {
        candidates.push({ ...place, alongM: decision.alongM });
      }
    }
    const best = pickAlertCandidate(candidates);
    if (!best) {
      lastAlert = null;
      return { alert: null, ack: null };
    }
    const distM = Math.max(0, best.alongM);
    const prev = alerted.get(best.ref) ?? null;
    const scheduled = stepAlertSchedule(prev, distM, nowMs);
    alerted.set(best.ref, scheduled.next);
    const alert: DeviceAlert = {
      ref: best.ref,
      distM,
      tailLat: best.tailLat,
      tailLon: best.tailLon,
      lvl: best.lvl,
      eventTMs: best.eventTMs,
      receivedAtMs: best.receivedAtMs,
      playAtMs: nowMs,
    };
    lastAlert = alert;
    if (!scheduled.speak) return { alert, ack: null };
    const ack = Ack.parse({
      v: 1,
      ref: best.ref,
      home: best.home,
      et: best.eventTMs,
      rx: best.receivedAtMs,
      play: nowMs,
      src: best.source,
      dist: distM,
      spd: lastSpeedMs,
      vis: visibilityM,
      lvl: best.lvl,
      gh5,
    });
    return { alert, ack };
  };

  return {
    vehicleIndex: opts.vehicleIndex,
    profile: opts.profile,
    calibrate(t0Ms, lat, lon, headingDeg, rng) {
      lastGh5 = Gh5.parse(encodeGh5(lat, lon));
      lastPos = { lat, lon, acc: config.sim.gpsNoiseM };
      const plan = calibrationPlan();
      const hz = config.motion.hz;
      const dt = 1000 / hz;
      let t = t0Ms - (plan.stillS + plan.accelPattern.length + 2) * 1000;
      estimator.startMountCheck(t);
      const stillSteps = Math.round(plan.stillS * hz) + 1;
      for (let i = 0; i < stillSteps; i += 1) {
        estimator.pushMotion(motionSample(t, 0, true));
        t += dt;
      }
      let v = 5;
      estimator.pushGps(gpsFix({ lat, lon, speedMs: v, headingDeg, tMs: t, rng }));
      for (const g of plan.accelPattern) {
        const startT = t;
        for (let i = 1; i <= hz; i += 1) {
          estimator.pushMotion(motionSample(startT + i * dt, g, false));
        }
        t = startT + 1000;
        v = Math.max(1, v + g);
        estimator.pushGps(gpsFix({ lat, lon, speedMs: v, headingDeg, tMs: t, rng }));
      }
      if (!estimator.snapshot().mountCalibrated) {
        estimator.skipMountCheck();
      }
      return t;
    },
    pushMotion(tMs, accelMs2, still) {
      const est = estimator.pushMotion(motionSample(tMs, accelMs2, still));
      if (!lastGh5 || !lastPos) return;
      detector.step({
        nowMs: tMs,
        gh5: lastGh5,
        pos: lastPos,
        estimate: est,
        match: lastMatch,
        knownHazards: knownHazards(tMs),
        profile: opts.profile,
        fogMode: fog.fogMode,
        sim: true,
        appVersion: APP_VERSION,
        trigger: 'motion',
      });
    },
    pushGps(step) {
      const fix = gpsFix(step);
      lastPos = { lat: fix.lat, lon: fix.lon, acc: fix.accM };
      const est = estimator.pushGps(fix);
      lastSpeedMs = est.vEstMs;
      lastMatch = matcher.matchFix({
        lat: fix.lat,
        lon: fix.lon,
        accM: fix.accM,
        speedMs: est.vEstMs,
        headingDeg: est.headingDeg ?? step.headingDeg,
        tMs: step.tMs,
      });
      const gh5 = Gh5.parse(encodeGh5(fix.lat, fix.lon));
      lastGh5 = gh5;
      const events = detector.step({
        nowMs: step.tMs,
        gh5,
        pos: lastPos,
        estimate: est,
        match: lastMatch,
        knownHazards: knownHazards(step.tMs),
        profile: opts.profile,
        fogMode: fog.fogMode,
        sim: true,
        appVersion: APP_VERSION,
        trigger: 'gps',
      });
      for (const event of events) Event.parse(event);
      const evaled = evaluate(step.tMs, gh5, step.visibilityM);
      return { events, alert: evaled.alert, ack: evaled.ack };
    },
    onHz(payload, rxMs) {
      const parsed = HzPayload.parse(payload);
      if (parsed.type === 'RESUMED') {
        heldFast.delete(parsed.hz);
        return;
      }
      if (parsed.type === 'TEAM_OFF') {
        heldFast.delete(parsed.id);
        return;
      }
      if (parsed.type === 'TEAM_ON') {
        heldFast.set(parsed.id, {
          id: parsed.id,
          home: parsed.home,
          type: 'TEAM',
          gradual: false,
          lat: parsed.pos.lat,
          lon: parsed.pos.lon,
          way: parsed.road?.way ?? null,
          dir: parsed.road?.dir ?? null,
          layer: parsed.road?.layer ?? null,
          cls: parsed.road?.cls ?? null,
          hdg: null,
          eventTMs: parsed.t,
          receivedAtMs: rxMs,
          expiresAtMs: parsed.until ?? parsed.t + config.ttl.teamDefaultMin * 60_000,
        });
        return;
      }
      if (parsed.type !== 'HARD_BRAKE' && parsed.type !== 'STOPPED' && parsed.type !== 'CRASH') {
        return;
      }
      heldFast.set(parsed.hz, {
        id: parsed.hz,
        home: parsed.home,
        type: parsed.type,
        gradual: parsed.flags.gradual,
        lat: parsed.pos.lat,
        lon: parsed.pos.lon,
        way: parsed.road?.way ?? null,
        dir: parsed.road?.dir ?? null,
        layer: parsed.road?.layer ?? null,
        cls: parsed.road?.cls ?? null,
        hdg: parsed.hdg,
        eventTMs: parsed.t,
        receivedAtMs: rxMs,
        expiresAtMs: fastExpiry(parsed.type, parsed.t),
      });
    },
    onState(payload, rxMs) {
      const ts = TileState.parse(payload);
      const prev = tileSeqs.get(ts.gh5) ?? -1;
      if (ts.seq <= prev) return;
      tileSeqs.set(ts.gh5, ts.seq);
      for (const [cid, entry] of heldClusters) {
        if (entry.home === ts.gh5) heldClusters.delete(cid);
      }
      for (const cluster of ts.clusters) {
        heldClusters.set(cluster.id, { cluster, home: ts.gh5, receivedAtMs: rxMs });
        for (const memberHz of cluster.hzs) {
          const prev = alerted.get(memberHz);
          if (prev && !alerted.has(cluster.id)) {
            alerted.set(cluster.id, prev);
            alerted.delete(memberHz);
          }
          heldFast.delete(memberHz);
        }
      }
      for (const clearedId of ts.cleared) heldClusters.delete(clearedId);
    },
    subscribeFilters(lat, lon) {
      const gh5 = Gh5.parse(encodeGh5(lat, lon));
      lastGh5 = gh5;
      const cells = neighbors9(gh5).map((cell) => Gh5.parse(cell));
      return tileFilters(stage, cells);
    },
    coversTile(gh5) {
      if (!lastGh5) return false;
      return neighbors9(lastGh5).includes(gh5);
    },
    match() {
      return lastMatch;
    },
    estimateSpeedMs() {
      return lastSpeedMs;
    },
    currentAlert() {
      return lastAlert;
    },
  };
}

export type { HeldFast };
