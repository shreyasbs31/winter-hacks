import type {
  Ack,
  Event,
  Gh5,
  HzPayload,
  KohraConfig,
  LatLon,
  RoadTile,
  StageConfig,
  TileCluster,
  TileState,
  VehicleProfile,
  Hz,
  RoadClass,
  RoadDir,
} from '@kohra/core/contracts';
import type { DetectorOptions, HazardDetector } from '@kohra/core/detect';
import type { SpeedEstimator } from '@kohra/core/estimate';
import type { GreedyMatcherOptions, RoadMatcher, TestAreaBox } from '@kohra/core/match';
import type { ClipId, LocaleCode } from '../i18n';

export interface RawGpsFix {
  readonly lat: number;
  readonly lon: number;
  readonly accM: number;
  readonly speedMs: number | null;
  readonly headingDeg: number | null;
  readonly tMs: number;
  readonly sim?: boolean;
}

export interface RawMotionSample {
  readonly axMs2: number;
  readonly ayMs2: number;
  readonly azMs2: number;
  readonly gxDegS: number;
  readonly gyDegS: number;
  readonly gzDegS: number;
  readonly tMs: number;
}

export interface LocationPermissionResult {
  readonly granted: boolean;
  readonly reason?: string;
}

export interface LocationPort {
  watch(
    onFix: (fix: RawGpsFix) => void,
    onError: (denied: boolean, message: string) => void,
  ): () => void;
  startRouteReplay(opts: {
    tile: RoadTile;
    wayId: number;
    speedKmh: number;
    profile: VehicleProfile;
    onFix: (fix: RawGpsFix) => void;
    onMotion: (sample: RawMotionSample) => void;
  }): boolean;
  stopRouteReplay(): void;
  isReplaying(): boolean;
}

export interface MotionPort {
  requestPermission(): Promise<{ readonly granted: boolean }>;
  subscribe(onSample: (sample: RawMotionSample) => void): () => void;
  isSupported(): boolean;
}

export interface TileStorePort {
  getTile(gh5: Gh5): Promise<RoadTile | null>;
  getLoadedTiles(): readonly RoadTile[];
  listAvailableWays(): readonly {
    readonly gh5: Gh5;
    readonly wayId: number;
    readonly name: string | null;
  }[];
  getTileForWay(wayId: number): RoadTile | null;
  clearCache(): Promise<void>;
}

export type InboundMessage =
  | {
      readonly kind: 'hz';
      readonly topic: string;
      readonly payload: HzPayload;
      readonly rxMs: number;
    }
  | {
      readonly kind: 'state';
      readonly topic: string;
      readonly payload: TileState;
      readonly rxMs: number;
    };

export type ConnectionStatus = 'connecting' | 'connected' | 'reconnecting' | 'disconnected';

export interface MessagingPort {
  connect(): Promise<void>;
  disconnect(): Promise<void>;
  subscribe(filters: readonly string[]): Promise<void>;
  unsubscribe(filters: readonly string[]): Promise<void>;
  publishEvent(topic: string, event: Event): Promise<void>;
  publishAck(topic: string, ack: Ack): Promise<void>;
  onMessage(handler: (msg: InboundMessage) => void): () => void;
  onStatus(handler: (status: ConnectionStatus) => void): () => void;
  status(): ConnectionStatus;
}

export type AudioPriority = 'red_plus' | 'red' | 'amber' | 'clear' | 'advice' | 'status';

export interface AudioRequest {
  readonly clipId: ClipId;
  readonly priority: AudioPriority;
  readonly tone?: 'amber' | 'red' | 'red_plus' | 'clear' | 'fault' | 'tick';
  readonly beepIntervalMs?: number | null;
  readonly onStart?: (playMs: number) => void;
}

export interface AudioPort {
  unlock(): Promise<{ readonly unlocked: boolean }>;
  setLocale(locale: LocaleCode): void;
  play(request: AudioRequest): void;
  setBeepInterval(intervalMs: number | null): void;
  stopAll(): void;
}

export interface WakeLockPort {
  acquire(): Promise<{ readonly active: boolean; readonly fallback: boolean }>;
  release(): Promise<void>;
  isFallbackActive(): boolean;
}

export interface VibratePort {
  vibrate(pattern: number | readonly number[]): void;
}

export type VisibilitySetting = 'auto' | 500 | 200 | 100 | 50 | 25;

export interface ConsentRecord {
  readonly version: number;
  readonly acceptedAtMs: number;
}

export interface OutboxEntry {
  readonly topic: string;
  readonly event: Event;
  readonly queuedAtMs: number;
}

export type TraceSample =
  | { readonly kind: 'gps'; readonly tMs: number; readonly data: RawGpsFix }
  | { readonly kind: 'motion'; readonly tMs: number; readonly data: RawMotionSample }
  | { readonly kind: 'hz'; readonly tMs: number; readonly data: HzPayload }
  | { readonly kind: 'state'; readonly tMs: number; readonly data: TileState };

export interface DriveSessionRecord {
  readonly startedAtMs: number;
  readonly updatedAtMs: number;
}

export interface PersistedDriveData {
  readonly consent: ConsentRecord | null;
  readonly onboarded: boolean;
  readonly locale: LocaleCode;
  readonly profile: VehicleProfile;
  readonly visibilitySetting: VisibilitySetting;
  readonly contacts: readonly string[];
  readonly outbox: readonly OutboxEntry[];
  readonly serverOffsetMs: number;
  readonly driveSession: DriveSessionRecord | null;
  readonly debugEnabled: boolean;
  readonly traces: readonly TraceSample[];
  readonly hazardCache: HazardCache;
}

export interface HazardCache {
  readonly clusters: readonly {
    readonly cluster: TileCluster;
    readonly home: Gh5;
    readonly receivedAtMs: number;
  }[];
  readonly fast: readonly {
    readonly id: Hz;
    readonly home: Gh5;
    readonly gh5: Gh5;
    readonly type: 'HARD_BRAKE' | 'STOPPED' | 'CRASH' | 'TEAM';
    readonly gradual: boolean;
    readonly lat: number;
    readonly lon: number;
    readonly way: number | null;
    readonly dir: RoadDir | null;
    readonly layer: number | null;
    readonly cls: RoadClass | null;
    readonly s: number | null;
    readonly hdg: number | null;
    readonly eventTMs: number;
    readonly receivedAtMs: number;
    readonly updatedAtMs: number;
    readonly expiresAtMs: number;
  }[];
}

export interface StoragePort {
  loadAll(): Promise<PersistedDriveData>;
  saveConsent(consent: ConsentRecord): Promise<void>;
  saveOnboarding(onboarded: boolean, locale: LocaleCode, profile: VehicleProfile): Promise<void>;
  saveLocale(locale: LocaleCode): Promise<void>;
  saveProfile(profile: VehicleProfile): Promise<void>;
  saveVisibilitySetting(setting: VisibilitySetting): Promise<void>;
  saveContacts(contacts: readonly string[]): Promise<void>;
  saveOutbox(outbox: readonly OutboxEntry[]): Promise<void>;
  saveServerOffset(offsetMs: number): Promise<void>;
  saveDriveSession(session: DriveSessionRecord | null): Promise<void>;
  saveDebugEnabled(enabled: boolean): Promise<void>;
  saveTraces(traces: readonly TraceSample[]): Promise<void>;
  saveHazardCache(cache: HazardCache): Promise<void>;
  wipeAll(): Promise<void>;
}

export interface NetworkPort {
  isOnline(): boolean;
  onChange(handler: (online: boolean) => void): () => void;
}

export interface LifecyclePort {
  isVisible(): boolean;
  onVisibilityChange(handler: (visible: boolean) => void): () => void;
  onPageHide(handler: () => void): () => void;
  acquireTabLock(): Promise<{ readonly acquired: boolean; release: () => void }>;
}

export interface SosPort {
  buildTelHref(): string;
  buildSmsHref(contacts: readonly string[], body: string): string;
  openExternalHref(href: string): void;
  shareLocation(opts: {
    readonly title: string;
    readonly text: string;
    readonly url: string;
  }): Promise<boolean>;
}

export interface ClockPort {
  nowMs(): number;
  toServerMs(deviceMs: number): number;
  offsetMs(): number;
  restoreOffset(offsetMs: number): void;
  refreshOffset(): Promise<number>;
  nudgeFromServerTs(serverTsMs: number): void;
}

export interface VisibilityFetchResult {
  readonly visM: number;
  readonly fetchedAtMs: number;
  readonly fromCache: boolean;
}

export interface VisibilityPort {
  fetchVisibility(pos: LatLon): Promise<VisibilityFetchResult | null>;
}

export interface DebugConsolePort {
  loadEruda(): Promise<void>;
  isReducedMotion(): boolean;
  onReducedMotionChange(handler: (reduced: boolean) => void): () => void;
  geohash5(lat: number, lon: number): Gh5;
  neighbors9(gh5: Gh5): readonly Gh5[];
  downloadJson(filename: string, value: unknown): void;
}

export interface CoreFactories {
  readonly createEstimator: (cfg?: KohraConfig) => SpeedEstimator;
  readonly createMatcher: (opts?: GreedyMatcherOptions) => RoadMatcher;
  readonly createDetector: (opts?: DetectorOptions) => HazardDetector;
}

export interface EngineAdapters {
  readonly stage: StageConfig;
  readonly testAreas: readonly TestAreaBox[];
  readonly appVersion: string;
  readonly location: LocationPort;
  readonly motion: MotionPort;
  readonly tileStore: TileStorePort;
  readonly messaging: MessagingPort;
  readonly audio: AudioPort;
  readonly wakeLock: WakeLockPort;
  readonly vibrate: VibratePort;
  readonly storage: StoragePort;
  readonly network: NetworkPort;
  readonly lifecycle: LifecyclePort;
  readonly sos: SosPort;
  readonly clock: ClockPort;
  readonly visibility: VisibilityPort;
  readonly debugConsole: DebugConsolePort;
}
