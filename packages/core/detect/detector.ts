import { ulid } from 'ulid';
import {
  config,
  type ClusterId,
  type Event,
  type EventRef,
  type EventRoad,
  type Gh5,
  type Hz,
  type KohraConfig,
  type RoadClass,
} from '@kohra/core/contracts';
import { toEventRoad } from '@kohra/core/match';
import { buildEvent, normalizeHeading, type EventContext } from './events';
import { SlidingMaxWindow } from './history';
import {
  findMergeCluster,
  findQueueAheadTarget,
  haversineM,
  isEligibleRoadClass,
  resolveEffectiveCls,
} from './targets';
import type {
  CrashReportInput,
  DetectInput,
  DetectorOptions,
  DetectorState,
  HazardDetector,
  OwnHazardRole,
  SosReportInput,
  StopPhase,
} from './index';

const MATCH_RETENTION_MS = 30_000;

type DwellState = Extract<StopPhase, { readonly kind: 'still_dwell' }>;
type BeaconRole = Extract<OwnHazardRole, { readonly kind: 'beacon' }>;

interface BrakeHold {
  readonly startedAtMs: number;
  readonly peakVMs: number;
}

interface BrakeCandidate {
  readonly createdAtMs: number;
  readonly v0Ms: number;
}

function dwellDurationS(cls: RoadClass, peakDecelMs2: number, cfg: KohraConfig): number {
  if (peakDecelMs2 >= cfg.stop.emergencyDecel) return cfg.stop.dwellEmergencyS;
  if (cls === 'motorway' || cls === 'trunk') return cfg.stop.dwellMotorwayS;
  if (cls === 'primary' || cls === 'secondary') return cfg.stop.dwellPrimaryS;
  return cfg.stop.dwellTertiaryS;
}

export function createHazardDetectorImpl(options?: DetectorOptions): HazardDetector {
  const cfg = options?.cfg ?? config;
  const nextHzId =
    options?.nextHzId ?? ((nowMs: number): Hz => ulid(Math.max(0, Math.round(nowMs))));

  let stopPhase: StopPhase = { kind: 'moving' };
  let role: OwnHazardRole = { kind: 'none' };
  let lastHardBrakeAtMs: number | null = null;
  let lastMatchWithin30s: { readonly road: EventRoad; readonly atMs: number } | null = null;
  let brakeHold: BrakeHold | null = null;
  let brakeCandidate: BrakeCandidate | null = null;
  let exitStillSinceMs: number | null = null;
  let lastMovingHeadingDeg: number | null = null;

  const priorSpeedWindow = new SlidingMaxWindow(cfg.stop.priorWindowS * 1000);
  const brakeSpeedWindow = new SlidingMaxWindow(cfg.brake.windowS * 1000);
  const peakDecelWindow = new SlidingMaxWindow(cfg.stop.peakWindowS * 1000);

  function recordTelemetry(ctx: EventContext): void {
    const vMs = Math.max(0, ctx.estimate.vEstMs);
    const decelMs2 = Math.max(0, -ctx.estimate.aEstMs2);
    priorSpeedWindow.push(ctx.nowMs, vMs);
    brakeSpeedWindow.push(ctx.nowMs, vMs);
    peakDecelWindow.push(ctx.nowMs, decelMs2);

    if (ctx.estimate.headingDeg !== null) {
      lastMovingHeadingDeg = normalizeHeading(ctx.estimate.headingDeg);
    }

    if (ctx.match.match !== null) {
      lastMatchWithin30s = { road: toEventRoad(ctx.match.match), atMs: ctx.nowMs };
    } else if (
      lastMatchWithin30s !== null &&
      ctx.nowMs - lastMatchWithin30s.atMs > MATCH_RETENTION_MS
    ) {
      lastMatchWithin30s = null;
    }
  }

  function expireHardBrakeRole(nowMs: number): void {
    if (
      role.kind === 'beacon' &&
      role.levelKind === 'HARD_BRAKE' &&
      nowMs - role.startedAtMs > cfg.hazard.hzReuseS * 1000
    ) {
      role = { kind: 'none' };
    }
  }

  function activeOwnHz(): Hz | null {
    return role.kind === 'beacon' ? role.hz : null;
  }

  function hasActiveHigherBeacon(): boolean {
    return role.kind === 'beacon' && role.levelKind !== 'HARD_BRAKE';
  }

  function isHardBrakeCooldownClear(nowMs: number): boolean {
    return lastHardBrakeAtMs === null || nowMs - lastHardBrakeAtMs >= cfg.brake.cooldownS * 1000;
  }

  function resolveReusableBeaconIdentity(
    input: DetectInput,
    fallbackHome: Gh5,
  ): { readonly hz: Hz; readonly seq: number; readonly ref: ClusterId | null; readonly home: Gh5 } {
    if (
      role.kind === 'beacon' &&
      role.levelKind === 'HARD_BRAKE' &&
      input.nowMs - role.startedAtMs <= cfg.hazard.hzReuseS * 1000
    ) {
      if (role.ref !== null) {
        return { hz: role.hz, seq: role.seq + 1, ref: role.ref, home: role.home };
      }
      const sameHomeMerge = findMergeCluster(input.knownHazards, input.match, cfg, role.hz);
      const ref = sameHomeMerge && sameHomeMerge.home === role.home ? sameHomeMerge.ref : null;
      return { hz: role.hz, seq: role.seq + 1, ref, home: role.home };
    }
    const merge = findMergeCluster(input.knownHazards, input.match, cfg, activeOwnHz());
    return {
      hz: nextHzId(input.nowMs),
      seq: 0,
      ref: merge?.ref ?? null,
      home: merge?.home ?? fallbackHome,
    };
  }

  function joinQueue(
    input: DetectInput,
    target: { readonly ref: EventRef; readonly home: Gh5 },
    road: EventRoad,
    spdBefore: number | null,
    decel: number | null,
    emitted: Event[],
  ): void {
    emitted.push(
      buildEvent(
        input,
        {
          type: 'QUEUE_JOIN',
          ref: target.ref,
          home: target.home,
          road,
          spdBefore,
          decel,
        },
        lastMovingHeadingDeg,
      ),
    );
    role = {
      kind: 'queue',
      ref: target.ref,
      home: target.home,
      lastPosSentAtMs: input.nowMs,
      lastPosSentAt: { lat: input.pos.lat, lon: input.pos.lon },
      exitSinceMs: null,
    };
  }

  function emitHardBrakeOrQueueJoin(input: DetectInput, v0Ms: number, emitted: Event[]): void {
    if (input.match.match === null) return;
    const road = toEventRoad(input.match.match);
    const decel = peakDecelWindow.max(input.nowMs);
    const queueTarget = findQueueAheadTarget(
      input.knownHazards,
      input.match,
      input.nowMs,
      cfg,
      activeOwnHz(),
    );
    if (queueTarget !== null) {
      joinQueue(input, queueTarget, road, v0Ms, decel, emitted);
      lastHardBrakeAtMs = input.nowMs;
      return;
    }
    const identity = resolveReusableBeaconIdentity(input, input.gh5);
    emitted.push(
      buildEvent(
        input,
        {
          type: 'HARD_BRAKE',
          ...identity,
          road,
          decel,
          spdBefore: v0Ms,
        },
        lastMovingHeadingDeg,
      ),
    );
    role = {
      kind: 'beacon',
      ...identity,
      levelKind: 'HARD_BRAKE',
      stopPos: { ...input.pos },
      stopRoad: road,
      lastHeartbeatMs: input.nowMs,
      startedAtMs: input.nowMs,
      movingSinceMs: null,
    };
    lastHardBrakeAtMs = input.nowMs;
  }

  function updateMotionHardBrake(input: DetectInput): void {
    if (
      !input.estimate.mountCalibrated ||
      !input.estimate.hasMotion ||
      role.kind === 'queue' ||
      hasActiveHigherBeacon() ||
      !isHardBrakeCooldownClear(input.nowMs)
    ) {
      if (!input.estimate.mountCalibrated || !input.estimate.hasMotion) {
        brakeHold = null;
        brakeCandidate = null;
      }
      return;
    }
    const vMs = Math.max(0, input.estimate.vEstMs);
    const minSpeedMs =
      (input.match.inTestArea ? cfg.test.brakeMinSpeedKmh : cfg.brake.minSpeedKmh) / 3.6;

    if (input.estimate.aEstMs2 <= -cfg.brake.decel) {
      if (brakeHold === null) {
        if (vMs >= minSpeedMs) {
          brakeHold = { startedAtMs: input.nowMs, peakVMs: vMs };
        }
      } else {
        brakeHold = {
          startedAtMs: brakeHold.startedAtMs,
          peakVMs: Math.max(brakeHold.peakVMs, vMs),
        };
      }
      if (
        brakeHold !== null &&
        brakeCandidate === null &&
        input.nowMs - brakeHold.startedAtMs >= cfg.brake.holdS * 1000
      ) {
        brakeCandidate = { createdAtMs: input.nowMs, v0Ms: brakeHold.peakVMs };
      }
      return;
    }
    brakeHold = null;
  }

  function updateGpsHardBrake(input: DetectInput, emitted: Event[]): void {
    const vMs = Math.max(0, input.estimate.vEstMs);
    if (input.estimate.mountCalibrated && input.estimate.hasMotion) {
      if (brakeCandidate === null) return;
      if (input.nowMs - brakeCandidate.createdAtMs > cfg.brake.windowS * 1000) {
        brakeCandidate = null;
        return;
      }
      if (brakeCandidate.v0Ms - vMs >= cfg.brake.speedDropKmh / 3.6) {
        if (
          isHardBrakeCooldownClear(input.nowMs) &&
          role.kind !== 'queue' &&
          !hasActiveHigherBeacon()
        ) {
          emitHardBrakeOrQueueJoin(input, brakeCandidate.v0Ms, emitted);
        }
        brakeCandidate = null;
        brakeHold = null;
      }
      return;
    }

    brakeHold = null;
    brakeCandidate = null;
    if (
      !isHardBrakeCooldownClear(input.nowMs) ||
      role.kind === 'queue' ||
      hasActiveHigherBeacon()
    ) {
      return;
    }
    const minNoMountMs =
      (input.match.inTestArea ? cfg.test.brakeMinSpeedKmh : cfg.brake.noMountMinKmh) / 3.6;
    const maxVWindow = brakeSpeedWindow.max(input.nowMs);
    if (maxVWindow >= minNoMountMs && maxVWindow - vMs >= cfg.brake.noMountDropKmh / 3.6) {
      emitHardBrakeOrQueueJoin(input, maxVWindow, emitted);
    }
  }

  function updateQueueOnGps(input: DetectInput, emitted: Event[]): void {
    const vMs = Math.max(0, input.estimate.vEstMs);
    const queueSpeedMs = cfg.queue.speedKmh / 3.6;

    if (role.kind === 'queue') {
      const queueExitMs = cfg.queue.exitKmh / 3.6;
      if (vMs > queueExitMs) {
        if (role.exitSinceMs === null) {
          role = { ...role, exitSinceMs: input.nowMs };
          return;
        }
        if (input.nowMs - role.exitSinceMs >= cfg.queue.exitHoldS * 1000) {
          if (input.match.match !== null) {
            emitted.push(
              buildEvent(
                input,
                {
                  type: 'QUEUE_POS',
                  ref: role.ref,
                  home: role.home,
                  road: toEventRoad(input.match.match),
                  spdBefore: null,
                  decel: null,
                },
                lastMovingHeadingDeg,
              ),
            );
          }
          role = { kind: 'none' };
        }
        return;
      }

      if (role.exitSinceMs !== null) {
        role = { ...role, exitSinceMs: null };
      }

      if (vMs < queueSpeedMs && input.match.match !== null) {
        const movedM = haversineM(role.lastPosSentAt, input.pos);
        if (
          movedM >= cfg.queue.posMoveM ||
          input.nowMs - role.lastPosSentAtMs >= cfg.queue.posMaxS * 1000
        ) {
          emitted.push(
            buildEvent(
              input,
              {
                type: 'QUEUE_POS',
                ref: role.ref,
                home: role.home,
                road: toEventRoad(input.match.match),
                spdBefore: null,
                decel: null,
              },
              lastMovingHeadingDeg,
            ),
          );
          role = {
            ...role,
            lastPosSentAtMs: input.nowMs,
            lastPosSentAt: { lat: input.pos.lat, lon: input.pos.lon },
          };
        }
      }
      return;
    }

    if (hasActiveHigherBeacon()) return;
    const vBeforeMs = priorSpeedWindow.max(input.nowMs);
    const effectiveCls = resolveEffectiveCls(input.match, cfg);
    if (
      vMs < queueSpeedMs &&
      vBeforeMs >= queueSpeedMs &&
      !input.match.stopContext.expected &&
      input.match.match !== null &&
      effectiveCls !== null &&
      isEligibleRoadClass(effectiveCls)
    ) {
      const queueTarget = findQueueAheadTarget(
        input.knownHazards,
        input.match,
        input.nowMs,
        cfg,
        activeOwnHz(),
      );
      if (queueTarget !== null) {
        joinQueue(input, queueTarget, toEventRoad(input.match.match), vBeforeMs, null, emitted);
      }
    }
  }

  function updateBeaconOnGps(input: DetectInput, emitted: Event[]): void {
    if (role.kind !== 'beacon' || role.levelKind === 'HARD_BRAKE') return;
    let activeBeacon: BeaconRole = role;
    const vMs = Math.max(0, input.estimate.vEstMs);
    const resumeSpeedMs = cfg.resume.speedKmh / 3.6;

    if (vMs > resumeSpeedMs) {
      if (activeBeacon.movingSinceMs === null) {
        activeBeacon = { ...activeBeacon, movingSinceMs: input.nowMs };
        role = activeBeacon;
      } else if (input.nowMs - activeBeacon.movingSinceMs >= cfg.resume.holdS * 1000) {
        const nextSeq = activeBeacon.seq + 1;
        emitted.push(
          buildEvent(
            input,
            {
              type: 'RESUMED',
              hz: activeBeacon.hz,
              seq: nextSeq,
              ref: activeBeacon.ref,
              home: activeBeacon.home,
              road: input.match.match ? toEventRoad(input.match.match) : null,
            },
            lastMovingHeadingDeg,
          ),
        );
        role = { kind: 'none' };
        return;
      }
    } else if (activeBeacon.movingSinceMs !== null) {
      activeBeacon = { ...activeBeacon, movingSinceMs: null };
      role = activeBeacon;
    }

    if (
      activeBeacon.stopRoad !== null &&
      input.nowMs - activeBeacon.lastHeartbeatMs >= cfg.beacon.heartbeatS * 1000
    ) {
      const nextSeq = activeBeacon.seq + 1;
      emitted.push(
        buildEvent(
          input,
          {
            type: 'HEARTBEAT',
            hz: activeBeacon.hz,
            seq: nextSeq,
            ref: activeBeacon.ref,
            home: activeBeacon.home,
            pos: activeBeacon.stopPos,
            road: activeBeacon.stopRoad,
          },
          lastMovingHeadingDeg,
        ),
      );
      role = {
        ...activeBeacon,
        seq: nextSeq,
        lastHeartbeatMs: input.nowMs,
      };
    }
  }

  function completeDwell(dwell: DwellState, input: DetectInput, emitted: Event[]): void {
    if (role.kind === 'queue' || hasActiveHigherBeacon()) {
      stopPhase = { kind: 'still_settled', stillAtMs: dwell.stillAtMs };
      return;
    }

    const queueTarget = findQueueAheadTarget(
      input.knownHazards,
      input.match,
      input.nowMs,
      cfg,
      activeOwnHz(),
    );
    if (queueTarget !== null) {
      joinQueue(input, queueTarget, dwell.stopRoad, dwell.vBeforeMs, null, emitted);
      stopPhase = { kind: 'still_settled', stillAtMs: dwell.stillAtMs };
      return;
    }

    const identity = resolveReusableBeaconIdentity(input, dwell.gh5);
    emitted.push(
      buildEvent(
        input,
        {
          type: 'STOPPED',
          ...identity,
          gh5: dwell.gh5,
          pos: dwell.stopPos,
          road: dwell.stopRoad,
          spdBefore: dwell.vBeforeMs,
          decel: dwell.peakDecelMs2,
          gradual: dwell.gradual,
        },
        lastMovingHeadingDeg,
      ),
    );
    role = {
      kind: 'beacon',
      ...identity,
      levelKind: 'STOPPED',
      stopPos: dwell.stopPos,
      stopRoad: dwell.stopRoad,
      lastHeartbeatMs: input.nowMs,
      startedAtMs: input.nowMs,
      movingSinceMs: null,
    };
    stopPhase = { kind: 'still_settled', stillAtMs: dwell.stillAtMs };
  }

  function enterStill(input: DetectInput, emitted: Event[]): void {
    exitStillSinceMs = null;
    if (role.kind === 'queue' || hasActiveHigherBeacon()) {
      stopPhase = { kind: 'still_settled', stillAtMs: input.nowMs };
      return;
    }

    const vBeforeMs = priorSpeedWindow.max(input.nowMs);
    const priorMinMs =
      (input.match.inTestArea ? cfg.test.stopPriorSpeedKmh : cfg.stop.priorSpeedKmh) / 3.6;
    const effectiveCls = resolveEffectiveCls(input.match, cfg);
    if (
      vBeforeMs < priorMinMs ||
      input.match.stopContext.expected ||
      input.match.match === null ||
      effectiveCls === null ||
      !isEligibleRoadClass(effectiveCls)
    ) {
      stopPhase = { kind: 'still_settled', stillAtMs: input.nowMs };
      return;
    }

    const queueTarget = findQueueAheadTarget(
      input.knownHazards,
      input.match,
      input.nowMs,
      cfg,
      activeOwnHz(),
    );
    if (queueTarget !== null) {
      joinQueue(input, queueTarget, toEventRoad(input.match.match), vBeforeMs, null, emitted);
      stopPhase = { kind: 'still_settled', stillAtMs: input.nowMs };
      return;
    }

    const peakDecelMs2 = peakDecelWindow.max(input.nowMs);
    const gradual = peakDecelMs2 < cfg.stop.gradualDecel;
    const dwellS = dwellDurationS(effectiveCls, peakDecelMs2, cfg);
    const dwellState: DwellState = {
      kind: 'still_dwell',
      stillAtMs: input.nowMs,
      dwellUntilMs: input.nowMs + dwellS * 1000,
      vBeforeMs,
      peakDecelMs2,
      gradual,
      stopPos: { ...input.pos },
      stopRoad: toEventRoad(input.match.match),
      gh5: input.gh5,
    };

    if (dwellS <= 0) {
      completeDwell(dwellState, input, emitted);
      return;
    }
    stopPhase = dwellState;
  }

  function updateStopMachineOnGps(input: DetectInput, emitted: Event[]): void {
    const vMs = Math.max(0, input.estimate.vEstMs);
    const stopEnterMs = cfg.stop.enterKmh / 3.6;
    const stopStillMs = cfg.stop.stillKmh / 3.6;
    const stopExitMs = cfg.stop.exitKmh / 3.6;

    switch (stopPhase.kind) {
      case 'moving':
        if (vMs < stopEnterMs) {
          stopPhase = {
            kind: 'stopping',
            enteredAtMs: input.nowMs,
            stillSinceMs: vMs < stopStillMs ? input.nowMs : null,
          };
          exitStillSinceMs = null;
        }
        return;

      case 'stopping':
        if (vMs > stopExitMs) {
          stopPhase = { kind: 'moving' };
          exitStillSinceMs = null;
          return;
        }
        if (vMs < stopStillMs) {
          if (stopPhase.stillSinceMs === null) {
            stopPhase = { ...stopPhase, stillSinceMs: input.nowMs };
          } else if (input.nowMs - stopPhase.stillSinceMs >= cfg.stop.stillHoldS * 1000) {
            enterStill(input, emitted);
          }
        } else if (stopPhase.stillSinceMs !== null) {
          stopPhase = { ...stopPhase, stillSinceMs: null };
        }
        return;

      case 'still_dwell':
      case 'still_settled': {
        if (vMs > stopExitMs) {
          if (exitStillSinceMs === null) {
            exitStillSinceMs = input.nowMs;
          } else if (input.nowMs - exitStillSinceMs >= cfg.stop.exitHoldS * 1000) {
            stopPhase = { kind: 'moving' };
            exitStillSinceMs = null;
            return;
          }
        } else {
          exitStillSinceMs = null;
        }
        if (stopPhase.kind === 'still_dwell' && input.nowMs >= stopPhase.dwellUntilMs) {
          completeDwell(stopPhase, input, emitted);
        }
        return;
      }

      default: {
        const _exhaustive: never = stopPhase;
        void _exhaustive;
      }
    }
  }

  return {
    step(input: DetectInput): readonly Event[] {
      recordTelemetry(input);
      if (input.trigger === 'motion') {
        expireHardBrakeRole(input.nowMs);
        updateMotionHardBrake(input);
        return [];
      }

      const emitted: Event[] = [];
      expireHardBrakeRole(input.nowMs);
      updateGpsHardBrake(input, emitted);
      updateQueueOnGps(input, emitted);
      updateBeaconOnGps(input, emitted);
      updateStopMachineOnGps(input, emitted);
      return emitted;
    },

    reportCrash(input: CrashReportInput): Event {
      recordTelemetry(input);
      expireHardBrakeRole(input.nowMs);

      const crashRoad =
        input.match.match !== null
          ? toEventRoad(input.match.match)
          : lastMatchWithin30s !== null &&
              input.nowMs - lastMatchWithin30s.atMs <= MATCH_RETENTION_MS
            ? lastMatchWithin30s.road
            : null;
      const vBeforeMs = priorSpeedWindow.max(input.nowMs);

      let hz: Hz;
      let seq: number;
      let ref: ClusterId | null;
      let home: Gh5;
      let stopPos = { ...input.pos };
      let stopRoad = crashRoad;
      let startedAtMs = input.nowMs;

      if (role.kind === 'beacon') {
        hz = role.hz;
        seq = role.seq + 1;
        home = role.home;
        if (role.ref !== null) {
          ref = role.ref;
        } else {
          const sameHomeMerge = findMergeCluster(input.knownHazards, input.match, cfg, role.hz);
          ref = sameHomeMerge && sameHomeMerge.home === role.home ? sameHomeMerge.ref : null;
        }
        if (role.levelKind !== 'HARD_BRAKE') {
          stopPos = role.stopPos;
          stopRoad = role.stopRoad ?? crashRoad;
          startedAtMs = role.startedAtMs;
        }
      } else {
        const merge = findMergeCluster(input.knownHazards, input.match, cfg);
        hz = nextHzId(input.nowMs);
        seq = 0;
        ref = merge?.ref ?? null;
        home = merge?.home ?? input.gh5;
      }

      role = {
        kind: 'beacon',
        hz,
        seq,
        levelKind: 'CRASH',
        home,
        ref,
        stopPos,
        stopRoad,
        lastHeartbeatMs: input.nowMs,
        startedAtMs,
        movingSinceMs: null,
      };
      if (stopPhase.kind === 'still_dwell') {
        stopPhase = { kind: 'still_settled', stillAtMs: stopPhase.stillAtMs };
      }

      return buildEvent(
        input,
        {
          type: 'CRASH',
          hz,
          seq,
          ref,
          home,
          road: crashRoad,
          spdBefore: vBeforeMs > 0 ? vBeforeMs : null,
          manual: input.manual,
        },
        lastMovingHeadingDeg,
      );
    },

    reportSos(input: SosReportInput): Event | null {
      recordTelemetry(input);
      if (role.kind !== 'beacon' || role.levelKind !== 'CRASH') return null;
      const nextSeq = role.seq + 1;
      const road =
        input.match.match !== null
          ? toEventRoad(input.match.match)
          : (role.stopRoad ??
            (lastMatchWithin30s !== null &&
            input.nowMs - lastMatchWithin30s.atMs <= MATCH_RETENTION_MS
              ? lastMatchWithin30s.road
              : null));

      role = { ...role, seq: nextSeq };
      return buildEvent(
        input,
        {
          type: input.outcome,
          hz: role.hz,
          seq: nextSeq,
          ref: role.ref,
          home: role.home,
          road,
        },
        lastMovingHeadingDeg,
      );
    },

    state(): DetectorState {
      return {
        stopPhase,
        role,
        lastHardBrakeAtMs,
        lastMatchWithin30s,
      };
    },

    reset(): void {
      stopPhase = { kind: 'moving' };
      role = { kind: 'none' };
      lastHardBrakeAtMs = null;
      lastMatchWithin30s = null;
      brakeHold = null;
      brakeCandidate = null;
      exitStillSinceMs = null;
      lastMovingHeadingDeg = null;
      priorSpeedWindow.clear();
      brakeSpeedWindow.clear();
      peakDecelWindow.clear();
    },
  };
}
