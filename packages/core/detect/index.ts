import type {
  AlertLevel,
  ClusterId,
  Event,
  EventRef,
  EventRoad,
  Gh5,
  Hz,
  KohraConfig,
  LatLon,
  Pos,
  RoadDir,
  VehicleProfile,
} from '@kohra/core/contracts';
import type { EstimateSnapshot } from '@kohra/core/estimate';
import type { MatchSnapshot } from '@kohra/core/match';
import { createHazardDetectorImpl } from './detector';

/** Minimal view of a held cluster or fast-path hazard needed for queue-ahead and 150 m `ref` checks. */
export interface KnownHazardTarget {
  readonly ref: EventRef;
  readonly home: Gh5;
  readonly lvl: AlertLevel;
  readonly head: LatLon;
  readonly tail: LatLon;
  readonly way: number | null;
  readonly dir: RoadDir | null;
  readonly layer: number | null;
  /** Signed metres from the vehicle along its look-ahead path (`null` if off path). */
  readonly alongPathM: number | null;
  /** Straight-line or path distance to the target (tail or head) in metres. */
  readonly distanceM: number | null;
  /** Active warning distance window for this target in metres (`FR-RLY-07`). */
  readonly warnDistM: number | null;
  /** Last time an alert played for this target, if any (`queue.alertWindowS`). */
  readonly alertedAtMs: number | null;
}

/** Stop state machine phase (`TD 8.4`, `FR-DET-02`). */
export type StopPhase =
  | { readonly kind: 'moving' }
  | {
      readonly kind: 'stopping';
      readonly enteredAtMs: number;
      readonly stillSinceMs: number | null;
    }
  | {
      readonly kind: 'still_dwell';
      readonly stillAtMs: number;
      readonly dwellUntilMs: number;
      readonly vBeforeMs: number;
      readonly peakDecelMs2: number;
      readonly gradual: boolean;
      readonly stopPos: Pos;
      readonly stopRoad: EventRoad;
      readonly gh5: Gh5;
    }
  | { readonly kind: 'still_settled'; readonly stillAtMs: number };

/** Vehicle's active hazard/queue role (`TD 5`, `TD 8.4`). */
export type OwnHazardRole =
  | { readonly kind: 'none' }
  | {
      readonly kind: 'beacon';
      readonly hz: Hz;
      readonly seq: number;
      readonly levelKind: 'HARD_BRAKE' | 'STOPPED' | 'CRASH';
      readonly home: Gh5;
      readonly ref: ClusterId | null;
      readonly stopPos: Pos;
      readonly stopRoad: EventRoad | null;
      readonly lastHeartbeatMs: number;
      readonly startedAtMs: number;
      readonly movingSinceMs: number | null;
    }
  | {
      readonly kind: 'queue';
      readonly ref: EventRef;
      readonly home: Gh5;
      readonly lastPosSentAtMs: number;
      readonly lastPosSentAt: LatLon;
      readonly exitSinceMs: number | null;
    };

export interface DetectorState {
  readonly stopPhase: StopPhase;
  readonly role: OwnHazardRole;
  readonly lastHardBrakeAtMs: number | null;
  readonly lastMatchWithin30s: { readonly road: EventRoad; readonly atMs: number } | null;
}

export interface DetectInput {
  readonly nowMs: number;
  readonly gh5: Gh5;
  readonly pos: Pos;
  readonly estimate: EstimateSnapshot;
  readonly match: MatchSnapshot;
  readonly knownHazards: readonly KnownHazardTarget[];
  readonly profile: VehicleProfile;
  readonly fogMode: boolean;
  readonly sim: boolean;
  readonly appVersion: string;
  /** `motion` checks calibrated hard-brake onset; `gps` confirms speed drops, stops, heartbeats, queue. */
  readonly trigger: 'motion' | 'gps';
}

export interface CrashReportInput {
  readonly nowMs: number;
  readonly gh5: Gh5;
  readonly pos: Pos;
  readonly estimate: EstimateSnapshot;
  readonly match: MatchSnapshot;
  readonly knownHazards: readonly KnownHazardTarget[];
  readonly profile: VehicleProfile;
  readonly fogMode: boolean;
  readonly sim: boolean;
  readonly appVersion: string;
  readonly manual: boolean;
}

export interface SosReportInput {
  readonly outcome: 'SOS_OK' | 'SOS_HELP';
  readonly nowMs: number;
  readonly gh5: Gh5;
  readonly pos: Pos;
  readonly estimate: EstimateSnapshot;
  readonly match: MatchSnapshot;
  readonly profile: VehicleProfile;
  readonly fogMode: boolean;
  readonly sim: boolean;
  readonly appVersion: string;
}

export interface DetectorOptions {
  readonly cfg?: KohraConfig;
  readonly nextHzId?: (nowMs: number) => Hz;
}

/** Stateful hazard detector consuming only `@kohra/core/estimate` and `@kohra/core/match`. */
export interface HazardDetector {
  step(input: DetectInput): readonly Event[];
  reportCrash(input: CrashReportInput): Event;
  reportSos(input: SosReportInput): Event | null;
  state(): DetectorState;
  reset(): void;
}

/** Creates the deterministic hazard detector (hard brake, unexpected stop, queue join/pos, heartbeat, resume, crash). */
export function createHazardDetector(options?: DetectorOptions): HazardDetector {
  return createHazardDetectorImpl(options);
}
