import type {
  AlertLevel,
  ClusterKind,
  EventRef,
  Gh5,
  Hz,
  Pos,
  StageName,
  VehicleProfile,
} from '@kohra/core/contracts';
import type { RoadMatch, StopContext } from '@kohra/core/match';
import type { LocaleCode } from '../i18n';
import type { ConnectionStatus, VisibilitySetting } from './ports';

export type ScreenKind =
  | 'loading'
  | 'welcome'
  | 'onboarding'
  | 'start'
  | 'resume'
  | 'mount_check'
  | 'drive'
  | 'beacon'
  | 'are_you_ok'
  | 'sos'
  | 'settings';

export type GpsHealth = 'ok' | 'degraded' | 'lost' | 'denied';

export type VisibilitySource = 'forecast' | 'user' | 'default';

export interface ActiveAlertView {
  readonly ref: EventRef;
  readonly lvl: AlertLevel | 'CLEAR';
  readonly kind: ClusterKind | 'OLD' | 'CLEAR';
  readonly distM: number;
  readonly isOldOffline: boolean;
  readonly gpsDegraded: boolean;
}

export interface BeaconView {
  readonly active: boolean;
  readonly hz: Hz | null;
  readonly kind: 'HARD_BRAKE' | 'STOPPED' | 'CRASH' | null;
  readonly warnedCount: number;
  readonly getOutActive: boolean;
  readonly startedAtMs: number | null;
}

export interface CrashFlowView {
  readonly countdownS: number;
  readonly sosPos: Pos | null;
  readonly crashReportedAtMs: number | null;
}

export interface DebugHazardRow {
  readonly id: string;
  readonly source: 'fast' | 'state';
  readonly lvl: AlertLevel;
  readonly kind: ClusterKind | 'OLD';
  readonly relevant: boolean;
  readonly reason: string;
  readonly distM: number | null;
  readonly expiresAtMs: number;
}

export interface DebugSnapshot {
  readonly stage: StageName;
  readonly gh5: Gh5 | null;
  readonly match: RoadMatch | null;
  readonly stopContext: StopContext;
  readonly lookAheadM: number;
  readonly inTestArea: boolean;
  readonly hasTileCoverage: boolean;
  readonly outboxCount: number;
  readonly hazards: readonly DebugHazardRow[];
  readonly traceRecording: boolean;
  readonly traceCount: number;
  readonly replaying: boolean;
  readonly replayWays: readonly {
    readonly gh5: Gh5;
    readonly wayId: number;
    readonly name: string | null;
  }[];
  readonly usingCoreFallback: boolean;
  readonly erudaLoaded: boolean;
}

export interface EngineSnapshot {
  readonly screen: ScreenKind;
  readonly previousScreen: ScreenKind | null;
  readonly locale: LocaleCode;
  readonly profile: VehicleProfile;
  readonly visibilitySetting: VisibilitySetting;
  readonly visibilityM: number;
  readonly visibilitySource: VisibilitySource;
  readonly visibilityFetchedAtMs: number | null;
  /** True while Auto is still waiting for the first forecast or fallback. */
  readonly visibilityPending: boolean;
  readonly fogMode: boolean;
  readonly speedKmh: number;
  readonly safeSpeedKmh: number;
  /** Mapped limit of the matched road (OpenStreetMap maxspeed), null when unmapped. */
  readonly speedLimitKmh: number | null;
  /** FR-MAP-01; the Drive screen shows any alert over it (FR-MAP-06). */
  readonly mapOpen: boolean;
  readonly inputLocked: boolean;
  readonly hasLocation: boolean;
  readonly gpsHealth: GpsHealth;
  readonly connectionStatus: ConnectionStatus;
  readonly isOnline: boolean;
  readonly hasTileCoverage: boolean;
  readonly inTestArea: boolean;
  readonly simulated: boolean;
  readonly simulationEnabled: boolean;
  readonly noMotion: boolean;
  readonly noMount: boolean;
  readonly mountSecondsLeft: number;
  readonly wakeLockFallback: boolean;
  readonly tabConflict: boolean;
  readonly pausedNotice: boolean;
  readonly reducedMotion: boolean;
  readonly activeAlert: ActiveAlertView | null;
  readonly clearFlashActive: boolean;
  readonly speedAmberWarning: boolean;
  readonly beacon: BeaconView;
  readonly crashFlow: CrashFlowView;
  readonly contacts: readonly string[];
  readonly debugOpen: boolean;
  readonly debugEnabled: boolean;
  readonly debug: DebugSnapshot;
  readonly errorBanner: string | null;
  readonly wipeNotice: boolean;
  readonly appVersion: string;
  readonly serverOffsetMs: number;
}
