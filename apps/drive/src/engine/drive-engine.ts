import {
  Ack,
  Event,
  Hz,
  Pos,
  config,
  tileFilters,
  topics,
  type ClusterId,
  type EventRef,
  type EventRoad,
  type Gh5,
  type RoadClass,
  type RoadTile,
  type VehicleProfile,
} from '@kohra/core/contracts';
import {
  createHazardDetector,
  type DetectorOptions,
  type HazardDetector,
  type KnownHazardTarget,
} from '@kohra/core/detect';
import { createSpeedEstimator, type SpeedEstimator } from '@kohra/core/estimate';
import {
  createGreedyMatcher,
  isInTestArea,
  toEventRoad,
  type GreedyMatcherOptions,
  type MatchSnapshot,
  type RoadMatcher,
} from '@kohra/core/match';
import {
  beepIntervalMs,
  stepAlertSchedule,
  stepFogHysteresis,
  stepSafeSpeedAdvice,
  warningDistanceM,
  type AlertScheduleState,
  type FogHysteresisState,
} from '@kohra/core/relevance';
import { levelOf } from '@kohra/core/severity';
import {
  evaluatePlaces,
  fastHazardExpiryMs,
  haversineDistanceM,
  isSameHazardType,
  mergeRelayPlaces,
  pickAlertClip,
  vsafeKmh,
  type HeldCluster,
  type HeldFastHazard,
} from './local-relay';
import { buildMapScene, traceWaysOf, type MapScene, type TraceWays } from './map-scene';
import type {
  AudioPriority,
  CoreFactories,
  EngineAdapters,
  InboundMessage,
  OutboxEntry,
  RawGpsFix,
  RawMotionSample,
  TraceSample,
  VisibilitySetting,
} from './ports';
import type { ActiveAlertView, EngineSnapshot, GpsHealth, ScreenKind } from './state';
import type { LocaleCode } from '../i18n';

const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const GET_OUT_ROAD_CLASSES: ReadonlySet<RoadClass> = new Set(['motorway', 'trunk', 'primary']);

function generateUlid(nowMs: number): Hz {
  let time = '';
  let t = Math.max(0, Math.floor(nowMs));
  for (let i = 0; i < 10; i += 1) {
    time = (CROCKFORD[t % 32] ?? '0') + time;
    t = Math.floor(t / 32);
  }
  let rand = '';
  for (let i = 0; i < 16; i += 1) {
    rand += CROCKFORD[Math.floor(Math.random() * 32)] ?? '0';
  }
  return Hz.parse(time + rand);
}

interface AlertTracker extends AlertScheduleState {
  readonly ref: EventRef;
}

export class DriveEngine {
  private readonly adapters: EngineAdapters;
  private readonly core: CoreFactories;
  private readonly listeners = new Set<(snapshot: EngineSnapshot) => void>();

  private estimator: SpeedEstimator;
  private matcher: RoadMatcher;
  private detector: HazardDetector;
  private liveSensors: {
    readonly estimator: SpeedEstimator;
    readonly detector: HazardDetector;
  } | null = null;
  private usingCoreFallback = false;

  private snap: EngineSnapshot;
  private fogState: FogHysteresisState = { fogMode: false, clearSinceMs: null };
  /** False until the first forecast or driver setting of this session. */
  private fogFromReading = false;
  private visFetchSeq = 0;
  private pendingFogClip: 'fog_on' | 'fog_off' | null = null;
  private outbox: OutboxEntry[] = [];
  private flushingOutbox = false;
  private subscribedTiles = new Set<string>();
  private tileSyncGen = 0;
  private currentGh5: Gh5 | null = null;
  private tilesSyncedGh5: Gh5 | null = null;
  private coverageTiles: RoadTile[] = [];
  private lastVisPos: { readonly lat: number; readonly lon: number; readonly atMs: number } | null =
    null;
  private lastMatch: MatchSnapshot = {
    match: null,
    path: null,
    stopContext: { expected: false },
    inTestArea: false,
    effectiveCls: null,
    hasTileCoverage: false,
  };
  private lastPos: Pos | null = null;
  private lastHeadingDeg = 0;
  private lastSpeedMs = 0;
  private lastGpsReceivedAtMs: number | null = null;
  private gpsDegradedSinceMs: number | null = null;
  private gpsLostAnnounced = false;
  private offlineSinceMs: number | null = null;
  private netFaultPlayedForOutage = false;
  private lastNetFaultPlayedAtMs: number | null = null;
  private gpsFixChain: Promise<void> = Promise.resolve();
  private mountCheckStartedAtMs: number | null = null;
  private hiddenAtMs: number | null = null;
  private nomapPlayedForFix = false;
  private adviceOverSinceMs: number | null = null;
  private lastAdviceAtMs: number | null = null;
  private lastSessionSaveAtMs = 0;
  private messagingRetryTimer: ReturnType<typeof setTimeout> | null = null;
  private messagingRetryAttempt = 0;
  private messagingWanted = false;

  private readonly heldClusters = new Map<ClusterId, HeldCluster>();
  private readonly heldFastHazards = new Map<Hz, HeldFastHazard>();
  private readonly tileSeqs = new Map<Gh5, number>();
  private readonly alertedTargets = new Map<EventRef, AlertTracker>();
  private activeTargetRef: EventRef | null = null;

  private traceRecording = false;
  private traces: TraceSample[] = [];

  private unsubLocation: (() => void) | null = null;
  private unsubMotion: (() => void) | null = null;
  private unsubMessagingMsg: (() => void) | null = null;
  private unsubMessagingStatus: (() => void) | null = null;
  private unsubNetwork: (() => void) | null = null;
  private unsubVisibility: (() => void) | null = null;
  private unsubPageHide: (() => void) | null = null;
  private unsubReducedMotion: (() => void) | null = null;
  private releaseTabLock: (() => void) | null = null;

  private mountTimer: ReturnType<typeof setInterval> | null = null;
  private gpsWatchdogTimer: ReturnType<typeof setInterval> | null = null;
  private netFaultTimer: ReturnType<typeof setInterval> | null = null;
  private clockRefreshTimer: ReturnType<typeof setInterval> | null = null;
  private visRefreshTimer: ReturnType<typeof setInterval> | null = null;
  private getOutTimer: ReturnType<typeof setTimeout> | null = null;
  private crashCountdownTimer: ReturnType<typeof setInterval> | null = null;
  private clearFlashTimer: ReturnType<typeof setTimeout> | null = null;

  private starting = false;
  private mapWaysKey = '';
  private mapWaysCache: TraceWays = new Map();

  constructor(adapters: EngineAdapters, core?: Partial<CoreFactories>) {
    this.adapters = adapters;
    this.core = {
      createEstimator: core?.createEstimator ?? createSpeedEstimator,
      createMatcher: core?.createMatcher ?? createGreedyMatcher,
      createDetector: core?.createDetector ?? createHazardDetector,
    };

    const instances = this.buildCoreInstances();
    this.estimator = instances.estimator;
    this.matcher = instances.matcher;
    this.detector = instances.detector;
    this.usingCoreFallback = instances.fallback;

    this.snap = {
      screen: 'loading',
      previousScreen: null,
      locale: 'en-IN',
      profile: 'CAR',
      visibilitySetting: 'auto',
      visibilityM: config.vis.defaultM,
      visibilitySource: 'default',
      visibilityFetchedAtMs: null,
      visibilityPending: true,
      fogMode: false,
      speedKmh: 0,
      safeSpeedKmh: vsafeKmh(config.vis.defaultM, 'CAR', null),
      speedLimitKmh: null,
      mapOpen: false,
      inputLocked: false,
      hasLocation: false,
      gpsHealth: 'ok',
      connectionStatus: 'disconnected',
      isOnline: adapters.network.isOnline(),
      hasTileCoverage: false,
      inTestArea: false,
      simulated: false,
      simulationEnabled: adapters.stage.simulation,
      noMotion: false,
      noMount: false,
      mountSecondsLeft: config.mount.checkS,
      wakeLockFallback: false,
      tabConflict: false,
      pausedNotice: false,
      reducedMotion: adapters.debugConsole.isReducedMotion(),
      activeAlert: null,
      clearFlashActive: false,
      speedAmberWarning: false,
      beacon: {
        active: false,
        hz: null,
        kind: null,
        warnedCount: 0,
        getOutActive: false,
        startedAtMs: null,
      },
      crashFlow: {
        countdownS: config.sos.countdownS,
        sosPos: null,
        crashReportedAtMs: null,
      },
      contacts: [],
      debugOpen: false,
      debugEnabled: false,
      debug: {
        stage: adapters.stage.stage,
        gh5: null,
        match: null,
        stopContext: { expected: false },
        lookAheadM: 0,
        inTestArea: false,
        hasTileCoverage: false,
        outboxCount: 0,
        hazards: [],
        traceRecording: false,
        traceCount: 0,
        replaying: false,
        replayWays: [],
        usingCoreFallback: this.usingCoreFallback,
        erudaLoaded: false,
      },
      errorBanner: null,
      wipeNotice: false,
      appVersion: adapters.appVersion,
      serverOffsetMs: adapters.clock.offsetMs(),
    };
  }

  private buildCoreInstances(): {
    readonly estimator: SpeedEstimator;
    readonly matcher: RoadMatcher;
    readonly detector: HazardDetector;
    readonly fallback: boolean;
  } {
    const matcherOpts: GreedyMatcherOptions = {
      tiles: this.coverageTiles,
      testAreas: this.adapters.testAreas,
      testAreasEnabled: this.adapters.stage.testAreas,
      cfg: config,
    };
    const detectorOpts: DetectorOptions = { cfg: config, nextHzId: generateUlid };

    const estimator = this.core.createEstimator(config);
    const matcher = this.core.createMatcher(matcherOpts);
    const detector = this.core.createDetector(detectorOpts);
    return { estimator, matcher, detector, fallback: false };
  }

  snapshot(): EngineSnapshot {
    return this.snap;
  }

  subscribe(listener: (snapshot: EngineSnapshot) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private update(patch: Partial<EngineSnapshot>): void {
    this.snap = { ...this.snap, ...patch };
    for (const listener of this.listeners) {
      listener(this.snap);
    }
  }

  async init(opts?: { readonly debugParam?: boolean }): Promise<void> {
    const persisted = await this.adapters.storage.loadAll();
    this.outbox = [...persisted.outbox];
    this.traces = [...persisted.traces];
    this.adapters.clock.restoreOffset(persisted.serverOffsetMs);
    const nowMs = this.adapters.clock.toServerMs(this.adapters.clock.nowMs());
    for (const entry of persisted.hazardCache.clusters) {
      if (entry.cluster.expires > nowMs) this.heldClusters.set(entry.cluster.id, entry);
    }
    for (const fast of persisted.hazardCache.fast) {
      if (fast.expiresAtMs > nowMs) this.heldFastHazards.set(fast.id, fast);
    }
    this.adapters.audio.setLocale(persisted.locale);

    const lock = await this.adapters.lifecycle.acquireTabLock();
    this.releaseTabLock = lock.release;

    this.unsubNetwork = this.adapters.network.onChange((online) => {
      this.handleNetworkStatus(online, this.adapters.messaging.status());
    });
    this.unsubMessagingStatus = this.adapters.messaging.onStatus((status) => {
      this.handleNetworkStatus(this.adapters.network.isOnline(), status);
    });
    this.unsubMessagingMsg = this.adapters.messaging.onMessage((msg) => {
      this.handleInboundMessage(msg);
    });
    this.unsubVisibility = this.adapters.lifecycle.onVisibilityChange((visible) => {
      void this.handleVisibilityChange(visible);
    });
    this.unsubPageHide = this.adapters.lifecycle.onPageHide(() => {
      this.hiddenAtMs = this.adapters.clock.nowMs();
    });
    this.unsubReducedMotion = this.adapters.debugConsole.onReducedMotionChange((reduced) => {
      this.update({ reducedMotion: reduced });
    });

    const initialVis =
      persisted.visibilitySetting === 'auto' ? config.vis.defaultM : persisted.visibilitySetting;
    const initialSource = persisted.visibilitySetting === 'auto' ? 'default' : 'user';
    const visibilityPending = persisted.visibilitySetting === 'auto';
    if (visibilityPending) {
      this.fogFromReading = false;
      this.fogState = { fogMode: false, clearSinceMs: null };
    } else {
      this.fogFromReading = true;
      this.fogState = this.fogFromFirstReading(initialVis);
    }

    let initialScreen: ScreenKind = 'start';
    if (!persisted.consent) {
      initialScreen = 'welcome';
    } else if (!persisted.onboarded) {
      initialScreen = 'onboarding';
    } else if (
      persisted.driveSession &&
      this.adapters.clock.nowMs() - persisted.driveSession.updatedAtMs <
        config.resume.windowMin * 60_000
    ) {
      initialScreen = 'resume';
    }

    const debugEnabled = Boolean(opts?.debugParam) || persisted.debugEnabled;
    if (opts?.debugParam) void this.loadEruda();

    this.update({
      screen: initialScreen,
      locale: persisted.locale,
      profile: persisted.profile,
      visibilitySetting: persisted.visibilitySetting,
      visibilityM: initialVis,
      visibilitySource: initialSource,
      visibilityPending,
      fogMode: this.fogState.fogMode,
      safeSpeedKmh: vsafeKmh(initialVis, persisted.profile, null),
      contacts: persisted.contacts,
      tabConflict: !lock.acquired,
      debugEnabled,
      debugOpen: Boolean(opts?.debugParam),
      serverOffsetMs: persisted.serverOffsetMs,
      debug: {
        ...this.snap.debug,
        outboxCount: this.outbox.length,
        traceCount: this.traces.length,
        replayWays: this.coverageWays(),
      },
    });
  }

  async acceptConsent(): Promise<void> {
    await this.adapters.storage.saveConsent({
      version: 1,
      acceptedAtMs: this.adapters.clock.nowMs(),
    });
    this.update({ screen: 'onboarding' });
  }

  async completeOnboarding(locale: LocaleCode, profile: VehicleProfile): Promise<void> {
    this.adapters.audio.setLocale(locale);
    await this.adapters.storage.saveOnboarding(true, locale, profile);
    this.update({
      locale,
      profile,
      safeSpeedKmh: vsafeKmh(this.snap.visibilityM, profile, this.getSpeedLimitKmh()),
      screen: 'start',
    });
  }

  async setLocale(locale: LocaleCode): Promise<void> {
    if (this.snap.inputLocked) return;
    this.adapters.audio.setLocale(locale);
    await this.adapters.storage.saveLocale(locale);
    this.update({ locale });
  }

  async setProfile(profile: VehicleProfile): Promise<void> {
    if (this.snap.inputLocked) return;
    await this.adapters.storage.saveProfile(profile);
    this.update({
      profile,
      safeSpeedKmh: vsafeKmh(this.snap.visibilityM, profile, this.getSpeedLimitKmh()),
    });
  }

  async setVisibilitySetting(setting: VisibilitySetting): Promise<void> {
    if (this.snap.inputLocked) return;
    await this.adapters.storage.saveVisibilitySetting(setting);
    if (setting === 'auto') {
      // Auto is a new source choice: the next forecast sets Fog Mode at once (FR-SPD-01, FR-SPD-04).
      this.fogFromReading = false;
      this.fogState = { fogMode: false, clearSinceMs: null };
      this.pendingFogClip = null;
      this.update({
        visibilitySetting: setting,
        visibilityPending: true,
        visibilityFetchedAtMs: null,
        fogMode: false,
      });
      if (!this.lastPos) return;
      await this.refreshVisibility(true);
      return;
    }
    const nowMs = this.adapters.clock.nowMs();
    this.update({ visibilitySetting: setting });
    this.applyVisibility(setting, 'user', nowMs, nowMs);
  }

  async setContacts(contacts: readonly string[]): Promise<void> {
    if (this.snap.inputLocked) return;
    const trimmed = contacts
      .map((c) => c.trim())
      .filter((c) => c.length > 0)
      .slice(0, 3);
    await this.adapters.storage.saveContacts(trimmed);
    this.update({ contacts: trimmed });
  }

  configureStart(): void {
    if (!this.snap.inputLocked && this.snap.screen === 'resume') this.update({ screen: 'start' });
  }

  openSettings(): void {
    if (this.snap.inputLocked) return;
    this.update({
      previousScreen: this.snap.screen === 'settings' ? this.snap.previousScreen : this.snap.screen,
      screen: 'settings',
      wipeNotice: false,
    });
  }

  closeSettings(): void {
    if (this.snap.inputLocked) return;
    this.update({
      screen: this.snap.previousScreen ?? 'start',
      previousScreen: null,
    });
  }

  /** FR-MAP-01: works at any speed, an exception to the input lock. */
  openMap(): void {
    if (this.snap.screen === 'drive' || this.snap.screen === 'beacon') {
      this.update({ mapOpen: true });
    }
  }

  closeMap(): void {
    this.update({ mapOpen: false });
  }

  /** TD 12.8: built on demand from what the phone already holds; nothing is published (FR-MAP-07). */
  mapScene(): MapScene {
    const role = this.detector.state().role;
    const places = mergeRelayPlaces({
      clusters: this.heldClusters,
      fastHazards: this.heldFastHazards,
      ownHz: role.kind === 'beacon' ? role.hz : null,
      isOnline: this.snap.isOnline && this.snap.connectionStatus === 'connected',
      offlineSinceMs: this.offlineSinceMs,
      nowMs: this.adapters.clock.nowMs(),
      path: this.lastMatch.path,
      index: this.lastMatch.hasTileCoverage ? this.matcher.index() : null,
    });
    return buildMapScene({
      places,
      clusters: this.heldClusters,
      fastHazards: this.heldFastHazards,
      ways: this.mapWays(),
      speedMs: this.lastSpeedMs,
      profile: this.snap.profile,
      me: this.lastPos
        ? { lat: this.lastPos.lat, lon: this.lastPos.lon, headingDeg: this.lastHeadingDeg }
        : null,
    });
  }

  /** Roads of the loaded tiles, rebuilt only when the set of tiles changes. */
  mapWays(): TraceWays {
    const tiles = this.coverageTiles;
    const key = tiles
      .map((t) => t.gh5)
      .sort()
      .join(',');
    if (key !== this.mapWaysKey) {
      this.mapWaysKey = key;
      this.mapWaysCache = traceWaysOf(tiles);
    }
    return this.mapWaysCache;
  }

  openDebugOverlay(): void {
    this.update({ debugOpen: true });
  }

  closeDebugOverlay(): void {
    this.update({ debugOpen: false });
  }

  async setDebugEnabled(enabled: boolean): Promise<void> {
    if (this.snap.inputLocked) return;
    await this.adapters.storage.saveDebugEnabled(enabled);
    this.update({ debugEnabled: enabled });
  }

  async wipeLocalData(): Promise<void> {
    if (this.snap.inputLocked) return;
    await this.adapters.storage.wipeAll();
    await this.adapters.tileStore.clearCache();
    this.outbox = [];
    this.traces = [];
    this.heldClusters.clear();
    this.heldFastHazards.clear();
    this.fogFromReading = false;
    this.fogState = { fogMode: false, clearSinceMs: null };
    void this.persistHazardCache();
    this.update({
      contacts: [],
      visibilitySetting: 'auto',
      visibilityM: config.vis.defaultM,
      visibilitySource: 'default',
      visibilityPending: true,
      fogMode: false,
      wipeNotice: true,
      debug: {
        ...this.snap.debug,
        outboxCount: 0,
        traceCount: 0,
        hazards: [],
      },
    });
  }

  async loadEruda(): Promise<void> {
    await this.adapters.debugConsole.loadEruda();
    this.update({
      debug: {
        ...this.snap.debug,
        erudaLoaded: true,
      },
    });
  }

  startDrive(opts?: { readonly fromResume?: boolean }): Promise<void> {
    if (this.snap.tabConflict || this.starting) return Promise.resolve();
    this.starting = true;
    this.messagingWanted = true;

    if (!opts?.fromResume && this.snap.visibilitySetting === 'auto') {
      this.fogFromReading = false;
      this.fogState = { fogMode: false, clearSinceMs: null };
      this.pendingFogClip = null;
      this.update({
        visibilityPending: true,
        visibilityM: config.vis.defaultM,
        visibilitySource: 'default',
        visibilityFetchedAtMs: null,
        fogMode: false,
      });
    }

    const motionPromise = this.adapters.motion.requestPermission();
    const audioPromise = this.adapters.audio.unlock();
    const wakePromise = this.adapters.wakeLock.acquire();

    let locationDenied = false;
    this.clearPosition();
    this.update({ hasLocation: false, gpsHealth: 'ok', inputLocked: false, speedKmh: 0 });
    this.lastGpsReceivedAtMs = this.adapters.clock.nowMs();
    this.gpsDegradedSinceMs = null;
    this.gpsLostAnnounced = false;
    this.unsubLocation?.();
    this.unsubLocation = this.adapters.location.watch(
      (fix) => this.handleGpsFix(fix),
      (denied, message) => {
        if (denied) {
          locationDenied = true;
          this.messagingWanted = false;
          this.clearMessagingRetry();
          this.stopDriveTimersAndSensors();
          this.clearPosition();
          void this.adapters.wakeLock.release();
          void this.adapters.storage.saveDriveSession(null);
          this.update({
            gpsHealth: 'denied',
            hasLocation: false,
            screen: 'start',
            errorBanner: message,
          });
        }
      },
    );

    return this.finishStartDrive(
      motionPromise,
      audioPromise,
      wakePromise,
      () => locationDenied,
      Boolean(opts?.fromResume),
    ).finally(() => {
      this.starting = false;
    });
  }

  private async finishStartDrive(
    motionPromise: Promise<{ readonly granted: boolean }>,
    audioPromise: Promise<{ readonly unlocked: boolean }>,
    wakePromise: Promise<{ readonly active: boolean; readonly fallback: boolean }>,
    locationDenied: () => boolean,
    fromResume: boolean,
  ): Promise<void> {
    const [motionRes, , wakeRes] = await Promise.all([motionPromise, audioPromise, wakePromise]);
    if (locationDenied()) {
      this.messagingWanted = false;
      this.clearMessagingRetry();
      this.stopDriveTimersAndSensors();
      await this.adapters.wakeLock.release();
      return;
    }
    const noMotion = !motionRes.granted || !this.adapters.motion.isSupported();
    if (noMotion) this.estimator.setMotionUnavailable();

    this.unsubMotion?.();
    if (!noMotion) {
      this.unsubMotion = this.adapters.motion.subscribe((sample) => {
        if (!this.adapters.location.isReplaying()) this.handleMotionSample(sample);
      });
    }

    this.startDriveTimers();
    const nowMs = this.adapters.clock.nowMs();
    await this.adapters.storage.saveDriveSession({ startedAtMs: nowMs, updatedAtMs: nowMs });
    if (locationDenied()) return;
    this.lastSessionSaveAtMs = nowMs;

    this.connectMessaging();
    this.adapters.audio.play({ clipId: 'on', priority: 'status' });
    void this.adapters.clock.refreshOffset().then((offset) => {
      void this.adapters.storage.saveServerOffset(offset);
      this.update({ serverOffsetMs: offset });
    });

    if (this.snap.visibilitySetting === 'auto') {
      void this.refreshVisibility(true);
    }

    if (!fromResume && !noMotion) {
      this.beginMountCheck(nowMs, wakeRes.fallback, noMotion);
    } else {
      if (noMotion) {
        this.estimator.setMotionUnavailable();
      } else {
        this.estimator.skipMountCheck();
      }
      this.enterDriveScreen(wakeRes.fallback, noMotion, false);
    }
  }

  private beginMountCheck(nowMs: number, wakeLockFallback: boolean, noMotion: boolean): void {
    this.estimator.startMountCheck(nowMs);
    this.mountCheckStartedAtMs = nowMs;
    this.clearMountTimer();
    this.update({
      screen: 'mount_check',
      mountSecondsLeft: config.mount.checkS,
      wakeLockFallback,
      noMotion,
      errorBanner: null,
    });
    this.mountTimer = setInterval(() => {
      this.finishMountCheckIfReady(wakeLockFallback, noMotion);
    }, 250);
  }

  private finishMountCheckIfReady(wakeLockFallback: boolean, noMotion: boolean): void {
    if (this.snap.screen !== 'mount_check' || this.mountCheckStartedAtMs === null) return;
    const nowMs = this.adapters.clock.nowMs();
    const elapsedS = (nowMs - this.mountCheckStartedAtMs) / 1000;
    const mount = this.estimator.snapshot().mountState;
    const remaining = Math.max(0, Math.ceil(config.mount.checkS - elapsedS));
    if (mount.kind === 'down_only' || mount.kind === 'calibrated') {
      this.clearMountTimer();
      this.mountCheckStartedAtMs = null;
      this.enterDriveScreen(wakeLockFallback, noMotion, false);
      return;
    }
    if (elapsedS >= config.mount.checkS * 2) {
      this.clearMountTimer();
      this.mountCheckStartedAtMs = null;
      this.estimator.skipMountCheck();
      this.enterDriveScreen(wakeLockFallback, noMotion, true);
      return;
    }
    if (remaining !== this.snap.mountSecondsLeft) {
      this.update({ mountSecondsLeft: remaining });
    }
  }

  skipMountCheck(): void {
    this.clearMountTimer();
    this.mountCheckStartedAtMs = null;
    this.estimator.skipMountCheck();
    this.enterDriveScreen(this.snap.wakeLockFallback, this.snap.noMotion, true);
  }

  private enterDriveScreen(wakeLockFallback: boolean, noMotion: boolean, noMount: boolean): void {
    this.update({
      screen: 'drive',
      wakeLockFallback,
      noMotion,
      noMount,
      mountSecondsLeft: 0,
      errorBanner: null,
    });
    this.playPendingFogClip();
  }

  async endDrive(): Promise<void> {
    if (this.snap.inputLocked) return;
    this.stopDriveTimersAndSensors();
    this.adapters.audio.stopAll();
    this.stopRouteReplay();
    await this.adapters.wakeLock.release();
    this.messagingWanted = false;
    this.clearMessagingRetry();
    await this.adapters.messaging.disconnect();
    this.subscribedTiles.clear();
    await this.adapters.storage.saveDriveSession(null);
    this.estimator.reset();
    this.clearPosition();
    this.detector.reset();
    this.alertedTargets.clear();
    this.activeTargetRef = null;
    this.update({
      screen: 'start',
      previousScreen: null,
      speedKmh: 0,
      mapOpen: false,
      inputLocked: false,
      hasLocation: false,
      gpsHealth: 'ok',
      activeAlert: null,
      clearFlashActive: false,
      simulated: false,
      beacon: {
        active: false,
        hz: null,
        kind: null,
        warnedCount: 0,
        getOutActive: false,
        startedAtMs: null,
      },
      crashFlow: {
        countdownS: config.sos.countdownS,
        sosPos: null,
        crashReportedAtMs: null,
      },
    });
  }

  private clearPosition(): void {
    this.lastPos = null;
    this.currentGh5 = null;
    this.tilesSyncedGh5 = null;
    this.coverageTiles = [];
    this.lastVisPos = null;
    this.matcher.reset();
    this.lastMatch = this.matcher.current();
  }

  private startDriveTimers(): void {
    this.stopDriveTimers();
    this.gpsWatchdogTimer = setInterval(() => this.checkGpsHealth(), 1000);
    this.clockRefreshTimer = setInterval(() => {
      void this.adapters.clock.refreshOffset().then((offset) => {
        void this.adapters.storage.saveServerOffset(offset);
        this.update({ serverOffsetMs: offset });
      });
    }, config.clock.offsetRefreshMin * 60_000);
    this.visRefreshTimer = setInterval(() => {
      if (this.snap.visibilitySetting === 'auto') {
        void this.refreshVisibility(false);
      }
    }, config.vis.refreshMin * 60_000);
  }

  private stopDriveTimers(): void {
    if (this.gpsWatchdogTimer) {
      clearInterval(this.gpsWatchdogTimer);
      this.gpsWatchdogTimer = null;
    }
    if (this.netFaultTimer) {
      clearInterval(this.netFaultTimer);
      this.netFaultTimer = null;
    }
    if (this.clockRefreshTimer) {
      clearInterval(this.clockRefreshTimer);
      this.clockRefreshTimer = null;
    }
    if (this.visRefreshTimer) {
      clearInterval(this.visRefreshTimer);
      this.visRefreshTimer = null;
    }
    if (this.getOutTimer) {
      clearTimeout(this.getOutTimer);
      this.getOutTimer = null;
    }
    if (this.crashCountdownTimer) {
      clearInterval(this.crashCountdownTimer);
      this.crashCountdownTimer = null;
    }
    if (this.clearFlashTimer) {
      clearTimeout(this.clearFlashTimer);
      this.clearFlashTimer = null;
    }
    this.clearMountTimer();
  }

  private stopDriveTimersAndSensors(): void {
    this.stopDriveTimers();
    this.unsubLocation?.();
    this.unsubLocation = null;
    this.unsubMotion?.();
    this.unsubMotion = null;
  }

  private clearMountTimer(): void {
    if (this.mountTimer) {
      clearInterval(this.mountTimer);
      this.mountTimer = null;
    }
  }

  private checkGpsHealth(): void {
    if (
      this.snap.screen !== 'drive' &&
      this.snap.screen !== 'beacon' &&
      this.snap.screen !== 'mount_check'
    ) {
      return;
    }
    if (this.lastGpsReceivedAtMs === null) return;
    const rawNow = this.adapters.clock.nowMs();
    const gapS = (rawNow - this.lastGpsReceivedAtMs) / 1000;
    if (gapS <= config.gps.degradedGapS) return;

    if (this.gpsDegradedSinceMs === null) {
      this.gpsDegradedSinceMs = this.lastGpsReceivedAtMs + config.gps.degradedGapS * 1000;
      this.update({ gpsHealth: 'degraded' });
    }
    const degradedS = (rawNow - this.gpsDegradedSinceMs) / 1000;
    if (degradedS >= config.gps.lostAfterS) {
      if (this.snap.gpsHealth !== 'lost') {
        this.adapters.audio.setBeepInterval(null);
        this.update({ gpsHealth: 'lost', activeAlert: null, inputLocked: false });
      }
      if (this.snap.screen === 'drive' || this.snap.screen === 'beacon') {
        this.announceGpsLostIfExtended(degradedS);
      }
    }
  }

  private gpsFixIsStale(rawFix: RawGpsFix, receivedAtMs: number): boolean {
    if (!Number.isFinite(rawFix.tMs) || rawFix.tMs <= 0) return true;
    return receivedAtMs - rawFix.tMs > config.gps.timeoutMs;
  }

  private markGpsUnusable(receivedAtMs: number, announce: boolean): GpsHealth {
    const wasLost = this.snap.gpsHealth === 'lost';
    if (this.gpsDegradedSinceMs === null) {
      this.gpsDegradedSinceMs = receivedAtMs;
    }
    const degradedS = (receivedAtMs - this.gpsDegradedSinceMs) / 1000;
    if (degradedS >= config.gps.lostAfterS) {
      if (!wasLost) this.adapters.audio.setBeepInterval(null);
      if (announce) this.announceGpsLostIfExtended(degradedS);
      return 'lost';
    }
    return 'degraded';
  }

  private announceGpsLostIfExtended(degradedS: number): void {
    if (this.gpsLostAnnounced || degradedS < config.gps.announceAfterS) return;
    this.gpsLostAnnounced = true;
    this.adapters.audio.setBeepInterval(null);
    this.adapters.audio.play({ clipId: 'gps_lost', priority: 'status', tone: 'fault' });
  }

  private announceGpsBackIfNeeded(): void {
    if (!this.gpsLostAnnounced) return;
    this.gpsLostAnnounced = false;
    this.adapters.audio.play({ clipId: 'gps_back', priority: 'status' });
  }

  private applyUnusableGps(receivedAtMs: number, announce: boolean): void {
    const nextGpsHealth = this.markGpsUnusable(receivedAtMs, announce);
    const lost = nextGpsHealth === 'lost';
    if (lost && this.snap.gpsHealth !== 'lost') {
      this.update({ gpsHealth: 'lost', activeAlert: null, inputLocked: false });
    } else if (this.snap.gpsHealth !== nextGpsHealth) {
      this.update({
        gpsHealth: nextGpsHealth,
        ...(lost ? { inputLocked: false } : {}),
      });
    }
    if (
      !lost &&
      (this.snap.screen === 'drive' || this.snap.screen === 'beacon') &&
      this.currentGh5 !== null &&
      this.lastMatch.hasTileCoverage
    ) {
      const evalRes = this.evaluateAndAlert(
        this.adapters.clock.toServerMs(receivedAtMs),
        this.lastSpeedMs,
        true,
        this.currentGh5,
      );
      this.update({
        activeAlert: evalRes.activeAlert,
        debug: { ...this.snap.debug, hazards: evalRes.rows },
      });
    }
  }

  private playPendingFogClip(): void {
    if (!this.pendingFogClip) return;
    const clipId = this.pendingFogClip;
    this.pendingFogClip = null;
    this.adapters.audio.play({ clipId, priority: 'status' });
  }

  handleMotionSample(sample: RawMotionSample): void {
    const onMountCheck = this.snap.screen === 'mount_check';
    if (!onMountCheck && this.snap.screen !== 'drive' && this.snap.screen !== 'beacon') return;
    if (this.traceRecording) {
      this.traces.push({ kind: 'motion', tMs: sample.tMs, data: sample });
    }
    const serverTMs = this.adapters.clock.toServerMs(sample.tMs);
    const est = this.estimator.pushMotion({ ...sample, tMs: serverTMs });
    if (onMountCheck) {
      this.finishMountCheckIfReady(this.snap.wakeLockFallback, this.snap.noMotion);
      return;
    }
    if (!this.currentGh5 || !this.lastPos) return;

    const events = this.detector.step({
      nowMs: serverTMs,
      gh5: this.currentGh5,
      pos: this.lastPos,
      estimate: est,
      match: this.lastMatch,
      knownHazards: this.buildKnownHazardTargets(serverTMs),
      profile: this.snap.profile,
      fogMode: this.snap.fogMode,
      sim: this.snap.simulated,
      appVersion: this.adapters.appVersion,
      trigger: 'motion',
    });
    this.processDetectorEvents(events, serverTMs);
  }

  handleGpsFix(rawFix: RawGpsFix): void {
    const receivedAtMs = this.adapters.clock.nowMs();
    this.lastGpsReceivedAtMs = receivedAtMs;
    this.gpsFixChain = this.gpsFixChain
      .then(() => this.applyGpsFix(rawFix, receivedAtMs))
      .catch(() => undefined);
  }

  private async applyGpsFix(rawFix: RawGpsFix, receivedAtMs: number): Promise<void> {
    const position = Pos.safeParse({ lat: rawFix.lat, lon: rawFix.lon, acc: rawFix.accM });
    const announce = this.snap.screen === 'drive' || this.snap.screen === 'beacon';
    if (!position.success) {
      this.applyUnusableGps(receivedAtMs, announce);
      return;
    }
    const stale = this.gpsFixIsStale(rawFix, receivedAtMs);
    if (stale || rawFix.accM > config.gps.degradedAccuracyM) {
      this.applyUnusableGps(receivedAtMs, announce);
      return;
    }

    const rawNow = receivedAtMs;
    const serverTMs = this.adapters.clock.toServerMs(rawNow);
    const pos = position.data;
    this.lastPos = pos;
    if (rawFix.headingDeg !== null) this.lastHeadingDeg = rawFix.headingDeg;
    if (this.snap.pausedNotice) this.update({ pausedNotice: false });

    if (this.traceRecording) {
      this.traces.push({ kind: 'gps', tMs: rawFix.tMs, data: rawFix });
    }

    this.gpsDegradedSinceMs = null;
    this.announceGpsBackIfNeeded();

    const est = this.estimator.pushGps({
      lat: rawFix.lat,
      lon: rawFix.lon,
      accM: rawFix.accM,
      speedMs: rawFix.speedMs,
      headingDeg: rawFix.headingDeg,
      tMs: serverTMs,
    });

    const speedMs = est.vEstMs;
    this.lastSpeedMs = speedMs;
    const speedKmh = Math.round(speedMs * 3.6);
    const inputLocked = speedMs * 3.6 > config.ui.inputLockKmh;
    const headingForMatch = est.headingDeg ?? rawFix.headingDeg;
    const gh5 = this.adapters.debugConsole.geohash5(rawFix.lat, rawFix.lon);
    const neighbors = this.adapters.debugConsole.neighbors9(gh5);
    const desired = tileFilters(this.adapters.stage.stage, neighbors);
    const desiredSet = new Set(desired);
    const missingSubscribe = desired.some((filter) => !this.subscribedTiles.has(filter));
    const extraSubscribe = [...this.subscribedTiles].some((filter) => !desiredSet.has(filter));
    if (
      gh5 !== this.currentGh5 ||
      missingSubscribe ||
      extraSubscribe ||
      this.tilesSyncedGh5 !== gh5
    ) {
      this.currentGh5 = gh5;
      await this.syncTileSubscriptionsAndData(gh5);
    }

    const matchSnap = this.matcher.matchFix({
      lat: rawFix.lat,
      lon: rawFix.lon,
      accM: rawFix.accM,
      speedMs,
      headingDeg: headingForMatch,
      tMs: serverTMs,
    });
    this.lastMatch = matchSnap;

    if (!matchSnap.hasTileCoverage && !this.nomapPlayedForFix) {
      this.nomapPlayedForFix = true;
      this.adapters.audio.play({ clipId: 'nomap', priority: 'status', tone: 'fault' });
    } else if (matchSnap.hasTileCoverage) {
      this.nomapPlayedForFix = false;
    }

    if (this.snap.visibilitySetting === 'auto') {
      if (
        !this.lastVisPos ||
        haversineDistanceM(this.lastVisPos.lat, this.lastVisPos.lon, rawFix.lat, rawFix.lon) >=
          config.vis.refreshKm * 1000
      ) {
        this.lastVisPos = { lat: rawFix.lat, lon: rawFix.lon, atMs: serverTMs };
        void this.refreshVisibility(false);
      }
    }

    const speedLimitKmh = matchSnap.match?.speedLimitKmh ?? null;
    const safeSpeedKmh = vsafeKmh(this.snap.visibilityM, this.snap.profile, speedLimitKmh);
    const speedAmberWarning = speedMs * 3.6 > safeSpeedKmh + 5;

    const simulated = Boolean(rawFix.sim) || this.adapters.location.isReplaying();
    const inTestArea =
      matchSnap.inTestArea ||
      (this.adapters.stage.testAreas && isInTestArea(pos, this.adapters.testAreas));

    const events = this.detector.step({
      nowMs: serverTMs,
      gh5,
      pos,
      estimate: est,
      match: matchSnap,
      knownHazards: this.buildKnownHazardTargets(serverTMs),
      profile: this.snap.profile,
      fogMode: this.snap.fogMode,
      sim: simulated,
      appVersion: this.adapters.appVersion,
      trigger: 'gps',
    });
    this.processDetectorEvents(events, serverTMs);

    const isDrivingScreen = this.snap.screen === 'drive' || this.snap.screen === 'beacon';
    const nextEval =
      isDrivingScreen && matchSnap.hasTileCoverage
        ? this.evaluateAndAlert(serverTMs, speedMs, false, gh5)
        : {
            activeAlert: null,
            rows: [],
          };

    if (
      isDrivingScreen &&
      this.snap.fogMode &&
      nextEval.activeAlert === null &&
      !this.snap.beacon.active
    ) {
      this.checkSafeSpeedAdvice(speedMs * 3.6, safeSpeedKmh, serverTMs);
    } else {
      this.adviceOverSinceMs = null;
    }

    if (serverTMs - this.lastSessionSaveAtMs >= 10_000) {
      this.lastSessionSaveAtMs = serverTMs;
      void this.adapters.storage.saveDriveSession({
        startedAtMs: serverTMs,
        updatedAtMs: serverTMs,
      });
    }

    const beaconRole = this.detector.state().role;
    const warnedCount =
      beaconRole.kind === 'beacon' ? this.lookupWarnedCount(beaconRole.hz, beaconRole.ref) : 0;

    this.update({
      gpsHealth: 'ok',
      hasLocation: true,
      speedKmh,
      safeSpeedKmh,
      speedLimitKmh,
      inputLocked,
      speedAmberWarning,
      hasTileCoverage: matchSnap.hasTileCoverage,
      inTestArea,
      simulated,
      activeAlert: nextEval.activeAlert,
      beacon: {
        ...this.snap.beacon,
        warnedCount,
      },
      debug: {
        ...this.snap.debug,
        gh5,
        match: matchSnap.match,
        stopContext: matchSnap.stopContext,
        lookAheadM: Math.round(matchSnap.path?.totalLengthM ?? 0),
        inTestArea,
        hasTileCoverage: matchSnap.hasTileCoverage,
        outboxCount: this.outbox.length,
        hazards: nextEval.rows,
        traceCount: this.traces.length,
        replaying: this.adapters.location.isReplaying(),
      },
    });
  }

  private checkSafeSpeedAdvice(speedKmh: number, safeSpeedKmh: number, nowMs: number): void {
    const stepped = stepSafeSpeedAdvice(
      { overSinceMs: this.adviceOverSinceMs, lastAdviceAtMs: this.lastAdviceAtMs },
      {
        fogMode: this.snap.fogMode,
        alertActive: this.snap.activeAlert !== null,
        beaconActive: this.snap.beacon.active,
        speedKmh,
        safeSpeedKmh,
        nowMs,
      },
    );
    this.adviceOverSinceMs = stepped.next.overSinceMs;
    this.lastAdviceAtMs = stepped.next.lastAdviceAtMs;
    if (stepped.speak) {
      this.adapters.audio.play({
        clipId: `speed_${safeSpeedKmh}`,
        priority: 'advice',
        tone: 'tick',
      });
    }
  }

  private getSpeedLimitKmh(): number | null {
    return this.lastMatch.match?.speedLimitKmh ?? null;
  }

  private async syncTileSubscriptionsAndData(gh5: Gh5): Promise<void> {
    const neighbors = this.adapters.debugConsole.neighbors9(gh5);
    const desired = new Set(tileFilters(this.adapters.stage.stage, neighbors));

    const gen = ++this.tileSyncGen;
    const toAdd = [...desired].filter((f) => !this.subscribedTiles.has(f));
    const toRemove = [...this.subscribedTiles].filter((f) => !desired.has(f));

    if (toRemove.length > 0) {
      try {
        await this.adapters.messaging.unsubscribe(toRemove);
        for (const filter of toRemove) this.subscribedTiles.delete(filter);
        if (gen !== this.tileSyncGen) return;
      } catch {
        // Keep the old filters so the next GPS fix retries unsubscribe.
      }
    }
    if (toAdd.length > 0) {
      try {
        await this.adapters.messaging.subscribe(toAdd);
        for (const filter of toAdd) this.subscribedTiles.add(filter);
        if (gen !== this.tileSyncGen) return;
      } catch {
        // Leave filters unsubscribed so the next GPS fix retries subscribe.
      }
    }

    if (this.tilesSyncedGh5 === gh5) return;

    const loaded: Array<RoadTile | null> = Array.from({ length: neighbors.length }, () => null);
    let next = 0;
    let loadFailed = false;
    const workers = [0, 1, 2].map(async () => {
      while (next < neighbors.length) {
        const index = next;
        next += 1;
        const tileGh5 = neighbors[index];
        if (tileGh5 === undefined) return;
        try {
          loaded[index] = await this.adapters.tileStore.getTile(tileGh5);
        } catch {
          loadFailed = true;
        }
      }
    });
    await Promise.all(workers);
    if (gen !== this.tileSyncGen) return;
    this.coverageTiles = loaded.filter((tile): tile is RoadTile => tile !== null);
    if (!loadFailed) this.tilesSyncedGh5 = gh5;
    this.matcher.updateTiles(this.coverageTiles);
    this.update({
      debug: { ...this.snap.debug, replayWays: this.coverageWays() },
    });
  }

  private coverageWays(): readonly {
    readonly gh5: Gh5;
    readonly wayId: number;
    readonly name: string | null;
  }[] {
    const ways = new Map<number, { gh5: Gh5; wayId: number; name: string | null }>();
    for (const tile of this.coverageTiles) {
      for (const way of tile.ways) {
        if (!ways.has(way.id)) ways.set(way.id, { gh5: tile.gh5, wayId: way.id, name: way.n });
      }
    }
    return [...ways.values()];
  }

  private processDetectorEvents(events: readonly Event[], nowMs: number): void {
    for (const event of events) {
      this.enqueueAndPublish(event);
      if (event.type === 'STOPPED') {
        this.enterBeaconMode(event.hz, 'STOPPED', nowMs);
      } else if (event.type === 'CRASH') {
        this.enterBeaconMode(event.hz, 'CRASH', nowMs);
      } else if (event.type === 'RESUMED') {
        this.exitBeaconMode();
      }
    }
  }

  private enterBeaconMode(hz: Hz, kind: 'HARD_BRAKE' | 'STOPPED' | 'CRASH', nowMs: number): void {
    this.adapters.audio.play({ clipId: 'beacon', priority: 'status' });
    if (this.getOutTimer) {
      clearTimeout(this.getOutTimer);
    }
    this.getOutTimer = setTimeout(() => {
      const cls = this.lastMatch.effectiveCls;
      if (
        this.snap.beacon.active &&
        this.snap.fogMode &&
        cls !== null &&
        GET_OUT_ROAD_CLASSES.has(cls)
      ) {
        this.adapters.audio.play({ clipId: 'get_out', priority: 'status' });
        this.update({
          beacon: {
            ...this.snap.beacon,
            getOutActive: true,
          },
        });
      }
    }, config.coach.getOutAfterS * 1000);

    const nextScreen: ScreenKind =
      this.snap.screen === 'are_you_ok' || this.snap.screen === 'sos' ? this.snap.screen : 'beacon';

    this.update({
      screen: nextScreen,
      beacon: {
        active: true,
        hz,
        kind,
        warnedCount: this.lookupWarnedCount(hz, null),
        getOutActive: false,
        startedAtMs: nowMs,
      },
    });
  }

  private exitBeaconMode(): void {
    if (this.getOutTimer) {
      clearTimeout(this.getOutTimer);
      this.getOutTimer = null;
    }
    const nextScreen: ScreenKind =
      this.snap.screen === 'are_you_ok' || this.snap.screen === 'sos' ? this.snap.screen : 'drive';
    this.update({
      screen: nextScreen,
      beacon: {
        active: false,
        hz: null,
        kind: null,
        warnedCount: 0,
        getOutActive: false,
        startedAtMs: null,
      },
    });
  }

  reportCrash(): void {
    if (this.snap.inputLocked) return;
    const nowMs = this.adapters.clock.toServerMs(this.adapters.clock.nowMs());
    const { currentGh5: gh5, lastPos: pos } = this;
    if (!gh5 || !pos) {
      this.startAreYouOkFlow(nowMs);
      return;
    }
    const est = this.estimator.snapshot();
    const event = this.detector.reportCrash({
      nowMs,
      gh5,
      pos,
      estimate: est,
      match: this.lastMatch,
      knownHazards: this.buildKnownHazardTargets(nowMs),
      profile: this.snap.profile,
      fogMode: this.snap.fogMode,
      sim: this.snap.simulated,
      appVersion: this.adapters.appVersion,
      manual: true,
    });
    this.enqueueAndPublish(event);
    const hz = event.hz ?? generateUlid(nowMs);
    this.enterBeaconMode(hz, 'CRASH', nowMs);
    this.startAreYouOkFlow(nowMs);
  }

  private startAreYouOkFlow(nowMs: number): void {
    if (this.crashCountdownTimer) {
      clearInterval(this.crashCountdownTimer);
    }
    let countdown: number = config.sos.countdownS;
    this.update({
      screen: 'are_you_ok',
      crashFlow: {
        countdownS: countdown,
        sosPos: this.lastPos,
        crashReportedAtMs: nowMs,
      },
    });
    this.adapters.audio.play({
      clipId: 'crash_ok',
      priority: 'red_plus',
      tone: 'red_plus',
    });
    this.adapters.audio.setBeepInterval(config.alert.beepMsAt500);
    this.crashCountdownTimer = setInterval(() => {
      countdown -= 1;
      if (countdown <= 0) {
        this.getHelp();
      } else {
        this.update({
          crashFlow: {
            ...this.snap.crashFlow,
            countdownS: countdown,
          },
        });
      }
    }, 1000);
  }

  confirmImOk(): void {
    if (this.crashCountdownTimer) {
      clearInterval(this.crashCountdownTimer);
      this.crashCountdownTimer = null;
    }
    this.publishSosOutcome('SOS_OK');
    this.adapters.audio.setBeepInterval(null);
    this.update({
      screen: this.snap.beacon.active && !this.snap.inputLocked ? 'beacon' : 'drive',
    });
  }

  getHelp(): void {
    if (this.crashCountdownTimer) {
      clearInterval(this.crashCountdownTimer);
      this.crashCountdownTimer = null;
    }
    this.publishSosOutcome('SOS_HELP');
    this.adapters.audio.setBeepInterval(null);
    this.update({
      screen: 'sos',
      crashFlow: {
        ...this.snap.crashFlow,
        countdownS: 0,
      },
    });
    this.adapters.audio.play({
      clipId: this.lastPos || this.snap.crashFlow.sosPos ? 'sos_options' : 'sos_call',
      priority: 'red_plus',
    });
  }

  private publishSosOutcome(outcome: 'SOS_OK' | 'SOS_HELP'): void {
    const { currentGh5: gh5, lastPos: pos } = this;
    if (!gh5 || !pos || !this.snap.crashFlow.sosPos) return;
    const sosEvent = this.detector.reportSos({
      outcome,
      nowMs: this.adapters.clock.toServerMs(this.adapters.clock.nowMs()),
      gh5,
      pos,
      estimate: this.estimator.snapshot(),
      match: this.lastMatch,
      profile: this.snap.profile,
      fogMode: this.snap.fogMode,
      sim: this.snap.simulated,
      appVersion: this.adapters.appVersion,
    });
    if (sosEvent) {
      this.enqueueAndPublish(sosEvent);
    }
  }

  returnFromSos(): void {
    if (this.snap.inputLocked) return;
    this.update({
      screen: this.snap.beacon.active ? 'beacon' : 'drive',
    });
  }

  callEmergency112(): void {
    this.adapters.sos.openExternalHref(this.adapters.sos.buildTelHref());
  }

  sendSosSms(smsBodyPrefix: string, timeLabel: string): void {
    const pos = this.snap.crashFlow.sosPos ?? this.lastPos;
    if (!pos || !this.snap.contacts.length || this.snap.inputLocked) return;
    const at = new Date(
      this.snap.crashFlow.crashReportedAtMs ?? this.adapters.clock.nowMs(),
    ).toISOString();
    const mapUrl = `https://maps.google.com/?q=${pos.lat.toFixed(5)},${pos.lon.toFixed(5)}`;
    const body = `${smsBodyPrefix} ${mapUrl}. ${timeLabel} ${at}.`;
    const href = this.adapters.sos.buildSmsHref(this.snap.contacts, body);
    this.adapters.sos.openExternalHref(href);
  }

  async shareSosLocation(
    title: string,
    smsBodyPrefix: string,
    timeLabel: string,
  ): Promise<boolean> {
    const pos = this.snap.crashFlow.sosPos ?? this.lastPos;
    if (!pos || this.snap.inputLocked) return false;
    const at = new Date(
      this.snap.crashFlow.crashReportedAtMs ?? this.adapters.clock.nowMs(),
    ).toISOString();
    const mapUrl = `https://maps.google.com/?q=${pos.lat.toFixed(5)},${pos.lon.toFixed(5)}`;
    const text = `${smsBodyPrefix} ${mapUrl}. ${timeLabel} ${at}.`;
    return this.adapters.sos.shareLocation({ title, text, url: mapUrl });
  }

  simulateStop(): void {
    const { currentGh5: gh5, lastPos: pos } = this;
    if (!this.adapters.stage.simulation || !gh5 || !pos) return;
    if (!this.lastMatch.match) return;
    const nowMs = this.adapters.clock.toServerMs(this.adapters.clock.nowMs());
    const hz = generateUlid(nowMs);
    const road: EventRoad = toEventRoad(this.lastMatch.match);
    const event = Event.parse({
      v: 1,
      hz,
      seq: 0,
      ref: null,
      home: gh5,
      type: 'STOPPED',
      t: nowMs,
      gh5,
      pos,
      spd: 0,
      spdBefore: 80 / 3.6,
      hdg: this.lastHeadingDeg,
      road,
      prof: this.snap.profile,
      decel: 3.2,
      flags: {
        noMotion: this.snap.noMotion,
        noMount: this.snap.noMount,
        gradual: false,
        fog: this.snap.fogMode,
        sim: true,
        test: this.snap.inTestArea,
      },
      app: this.adapters.appVersion,
    });
    this.enqueueAndPublish(event);
    this.enterBeaconMode(hz, 'STOPPED', nowMs);
  }

  simulateResume(): void {
    const { currentGh5: gh5, lastPos: pos } = this;
    if (!this.adapters.stage.simulation || !gh5 || !pos) return;
    const nowMs = this.adapters.clock.toServerMs(this.adapters.clock.nowMs());
    const hz = this.snap.beacon.hz ?? generateUlid(nowMs);
    const event = Event.parse({
      v: 1,
      hz,
      seq: 1,
      ref: null,
      home: gh5,
      type: 'RESUMED',
      t: nowMs,
      gh5,
      pos,
      spd: 25 / 3.6,
      spdBefore: null,
      hdg: this.lastHeadingDeg,
      road: this.lastMatch.match ? toEventRoad(this.lastMatch.match) : null,
      prof: this.snap.profile,
      decel: null,
      flags: {
        noMotion: this.snap.noMotion,
        noMount: this.snap.noMount,
        gradual: false,
        fog: this.snap.fogMode,
        sim: true,
        test: this.snap.inTestArea,
      },
      app: this.adapters.appVersion,
    });
    this.enqueueAndPublish(event);
    this.exitBeaconMode();
  }

  startTraceRecording(): void {
    this.traceRecording = true;
    this.traces = [];
    this.update({
      debug: {
        ...this.snap.debug,
        traceRecording: true,
        traceCount: 0,
      },
    });
  }

  async stopTraceRecording(): Promise<readonly TraceSample[]> {
    this.traceRecording = false;
    await this.adapters.storage.saveTraces(this.traces);
    this.update({
      debug: {
        ...this.snap.debug,
        traceRecording: false,
        traceCount: this.traces.length,
      },
    });
    return this.traces;
  }

  exportTraces(): void {
    this.adapters.debugConsole.downloadJson(
      `kohra-trace-${String(this.adapters.clock.nowMs())}.json`,
      {
        v: 1,
        samples: this.traces,
      },
    );
  }

  startRouteReplay(wayId: number, speedKmh: number): void {
    if (
      !this.adapters.stage.simulation ||
      this.snap.inputLocked ||
      this.liveSensors ||
      this.snap.screen !== 'drive' ||
      this.snap.beacon.active
    )
      return;
    const tile = this.adapters.tileStore.getTileForWay(wayId);
    if (!tile) return;
    const liveSensors = { estimator: this.estimator, detector: this.detector };
    this.liveSensors = liveSensors;
    this.estimator = this.core.createEstimator(config);
    this.estimator.skipMountCheck();
    this.detector = this.core.createDetector({ cfg: config, nextHzId: generateUlid });
    this.matcher.reset();
    this.alertedTargets.clear();
    const started = this.adapters.location.startRouteReplay({
      tile,
      wayId,
      speedKmh,
      profile: this.snap.profile,
      onFix: (fix) => this.handleGpsFix(fix),
      onMotion: (sample) => this.handleMotionSample(sample),
    });
    if (!started) {
      this.estimator = liveSensors.estimator;
      this.detector = liveSensors.detector;
      this.liveSensors = null;
      return;
    }
    this.update({
      simulated: true,
      debug: {
        ...this.snap.debug,
        replaying: true,
      },
    });
  }

  stopRouteReplay(): void {
    if (this.snap.inputLocked || !this.liveSensors) return;
    this.adapters.location.stopRouteReplay();
    this.estimator = this.liveSensors.estimator;
    this.detector = this.liveSensors.detector;
    this.liveSensors = null;
    this.clearPosition();
    this.alertedTargets.clear();
    this.activeTargetRef = null;
    if (this.snap.beacon.active) this.exitBeaconMode();
    this.update({
      simulated: false,
      hasLocation: false,
      activeAlert: null,
      debug: {
        ...this.snap.debug,
        replaying: false,
      },
    });
  }

  private handleInboundMessage(msg: InboundMessage): void {
    const nowMs = this.adapters.clock.toServerMs(this.adapters.clock.nowMs());
    const rxMs = this.adapters.clock.toServerMs(msg.rxMs);
    if (this.traceRecording) {
      this.traces.push(
        msg.kind === 'hz'
          ? { kind: 'hz', tMs: rxMs, data: msg.payload }
          : { kind: 'state', tMs: rxMs, data: msg.payload },
      );
    }
    if (msg.kind === 'hz') {
      const p = msg.payload;
      if (p.type === 'RESUMED') {
        this.heldFastHazards.delete(p.hz);
        this.maybeDismissAndClear(p.hz);
      } else if (p.type === 'TEAM_OFF') {
        this.heldFastHazards.delete(p.id);
        this.maybeDismissAndClear(p.id);
      } else if (isSameHazardType(p)) {
        const id = p.type === 'TEAM_ON' ? p.id : p.hz;
        const expiresAtMs = fastHazardExpiryMs(p);
        const existing = this.heldFastHazards.get(id);
        if (!existing || p.t >= existing.eventTMs) {
          this.heldFastHazards.set(id, {
            id,
            home: p.home,
            gh5: p.gh5,
            type: p.type === 'TEAM_ON' ? 'TEAM' : p.type,
            gradual: p.type === 'TEAM_ON' ? false : p.flags.gradual,
            lat: p.pos.lat,
            lon: p.pos.lon,
            way: p.road?.way ?? null,
            dir: p.road?.dir ?? null,
            layer: p.road?.layer ?? null,
            cls: p.road?.cls ?? null,
            s: p.road?.s ?? null,
            hdg: p.type === 'TEAM_ON' ? null : p.hdg,
            eventTMs: p.t,
            receivedAtMs: rxMs,
            updatedAtMs: p.t,
            expiresAtMs,
          });
        }
      }
    } else {
      const ts = msg.payload;
      this.adapters.clock.nudgeFromServerTs(ts.ts);
      const prevSeq = this.tileSeqs.get(ts.gh5) ?? -1;
      if (ts.seq <= prevSeq) return;
      this.tileSeqs.set(ts.gh5, ts.seq);

      for (const [cid, entry] of this.heldClusters) {
        if (entry.home === ts.gh5) {
          this.heldClusters.delete(cid);
        }
      }
      for (const cluster of ts.clusters) {
        this.heldClusters.set(cluster.id, {
          cluster,
          home: ts.gh5,
          receivedAtMs: rxMs,
        });
        for (const memberHz of cluster.hzs) {
          const prev = this.alertedTargets.get(memberHz);
          if (prev && !this.alertedTargets.has(cluster.id)) {
            this.alertedTargets.set(cluster.id, { ...prev, ref: cluster.id });
            this.alertedTargets.delete(memberHz);
          }
          this.heldFastHazards.delete(memberHz);
        }
      }
      for (const clearedId of ts.cleared) {
        this.heldClusters.delete(clearedId);
        this.maybeDismissAndClear(clearedId);
      }
    }

    void this.persistHazardCache();

    if (
      (this.snap.screen === 'drive' || this.snap.screen === 'beacon') &&
      this.snap.gpsHealth !== 'lost' &&
      this.currentGh5 !== null &&
      this.lastMatch.hasTileCoverage
    ) {
      const evalRes = this.evaluateAndAlert(
        nowMs,
        this.lastSpeedMs,
        this.snap.gpsHealth === 'degraded',
        this.currentGh5,
      );
      const beaconRole = this.detector.state().role;
      const warnedCount =
        beaconRole.kind === 'beacon' ? this.lookupWarnedCount(beaconRole.hz, beaconRole.ref) : 0;
      this.update({
        activeAlert: evalRes.activeAlert,
        beacon: {
          ...this.snap.beacon,
          warnedCount,
        },
        debug: {
          ...this.snap.debug,
          hazards: evalRes.rows,
        },
      });
    }
  }

  private evaluateAndAlert(
    nowMs: number,
    speedMs: number,
    gpsDegraded: boolean,
    gh5: Gh5,
  ): {
    readonly activeAlert: ActiveAlertView | null;
    readonly rows: EngineSnapshot['debug']['hazards'];
  } {
    const ownRole = this.detector.state().role;
    const ownHz = ownRole.kind === 'beacon' ? ownRole.hz : null;

    const index = this.lastMatch.hasTileCoverage ? this.matcher.index() : null;
    const places = mergeRelayPlaces({
      clusters: this.heldClusters,
      fastHazards: this.heldFastHazards,
      ownHz,
      isOnline: this.snap.isOnline && this.snap.connectionStatus === 'connected',
      offlineSinceMs: this.offlineSinceMs,
      nowMs,
      path: this.lastMatch.path,
      index,
    });

    const liveRefs = new Set<string>();
    for (const place of places) {
      liveRefs.add(place.ref);
      for (const memberHz of place.hzs) liveRefs.add(memberHz);
    }
    for (const ref of [...this.alertedTargets.keys()]) {
      if (!liveRefs.has(ref)) this.maybeDismissAndClear(ref);
    }

    const evaluated = evaluatePlaces({
      places,
      path: this.lastMatch.path,
      index,
      effectiveCls: this.lastMatch.effectiveCls,
      speedMs,
      profile: this.snap.profile,
      inTestArea: this.snap.inTestArea,
    });

    for (const dismissed of evaluated.behindDismissedRefs) {
      this.maybeDismissAndClear(dismissed);
    }

    if (!evaluated.best || evaluated.best.alongM === null) {
      this.adapters.audio.setBeepInterval(null);
      this.activeTargetRef = null;
      return { activeAlert: null, rows: evaluated.rows };
    }

    const target = evaluated.best.place;
    const distM = Math.max(0, Math.round(evaluated.best.alongM));
    const prev = this.alertedTargets.get(target.ref);
    const scheduled = stepAlertSchedule(prev ?? null, distM, nowMs);
    const bucket = scheduled.bucket;
    const shouldSpeak = scheduled.speak;

    const beepMs = beepIntervalMs(target.lvl, distM);
    this.adapters.audio.setBeepInterval(beepMs);

    if (shouldSpeak) {
      const clipId = pickAlertClip(target.kind, bucket, gpsDegraded);
      const priority: AudioPriority =
        target.lvl === 'RED_PLUS' ? 'red_plus' : target.lvl === 'RED' ? 'red' : 'amber';
      const tone = target.lvl === 'RED_PLUS' ? 'red_plus' : target.lvl === 'RED' ? 'red' : 'amber';

      if (target.lvl === 'RED' || target.lvl === 'RED_PLUS') {
        this.adapters.vibrate.vibrate(target.lvl === 'RED_PLUS' ? [250, 100, 250] : [200]);
      }

      const src = !this.snap.isOnline ? 'cache' : target.source;

      this.adapters.audio.play({
        clipId,
        priority,
        tone,
        beepIntervalMs: beepMs,
        onStart: (playMs) => {
          const ack = Ack.parse({
            v: 1,
            ref: target.ref,
            home: target.home,
            et: target.eventTMs,
            rx: target.receivedAtMs,
            play: this.adapters.clock.toServerMs(playMs),
            src,
            dist: distM,
            spd: speedMs,
            vis: this.snap.visibilityM,
            lvl: target.lvl,
            gh5,
          });
          void this.adapters.messaging
            .publishAck(topics.ruleAck(this.adapters.stage.stage), ack)
            .catch(() => undefined);
        },
      });

      this.alertedTargets.set(target.ref, {
        ref: target.ref,
        ...scheduled.next,
      });
    } else if (prev) {
      this.alertedTargets.set(target.ref, {
        ...prev,
        ...scheduled.next,
      });
    }

    this.activeTargetRef = target.ref;

    return {
      activeAlert: {
        ref: target.ref,
        lvl: target.lvl,
        kind: target.kind,
        distM,
        isOldOffline: target.isOldOffline,
        gpsDegraded,
      },
      rows: evaluated.rows,
    };
  }

  private maybeDismissAndClear(ref: EventRef): void {
    const tracker = this.alertedTargets.get(ref);
    if (tracker && tracker.spokenCount > 0) {
      this.alertedTargets.delete(ref);
      this.adapters.audio.setBeepInterval(null);
      this.adapters.audio.play({ clipId: 'clear', priority: 'clear', tone: 'clear' });
      this.triggerClearFlash();
    } else {
      this.alertedTargets.delete(ref);
    }
    if (this.activeTargetRef === ref) {
      this.activeTargetRef = null;
      this.update({ activeAlert: null });
    }
  }

  private triggerClearFlash(): void {
    if (this.clearFlashTimer) {
      clearTimeout(this.clearFlashTimer);
    }
    this.update({ clearFlashActive: true });
    this.clearFlashTimer = setTimeout(() => {
      this.clearFlashTimer = null;
      this.update({ clearFlashActive: false });
    }, 1000);
  }

  private lookupWarnedCount(hz: Hz, ref: ClusterId | null): number {
    if (ref) {
      const hit = this.heldClusters.get(ref);
      if (hit) return hit.cluster.warned;
    }
    for (const [, entry] of this.heldClusters) {
      if (entry.cluster.hzs.includes(hz)) {
        return entry.cluster.warned;
      }
    }
    return 0;
  }

  private buildKnownHazardTargets(nowMs: number): readonly KnownHazardTarget[] {
    const pos = this.lastPos;
    if (!pos) return [];
    const out: KnownHazardTarget[] = [];
    for (const [, entry] of this.heldClusters) {
      const c = entry.cluster;
      if (c.expires <= nowMs || c.state !== 'ACTIVE') continue;
      const proj = this.lastMatch.path
        ? this.matcher.index().projectOnPath(this.lastMatch.path, c.tail)
        : null;
      const alertInfo = this.alertedTargets.get(c.id);
      const warnDistM = warningDistanceM(this.lastSpeedMs, this.snap.profile, c.lvl);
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
        distanceM: haversineDistanceM(pos.lat, pos.lon, c.tail.lat, c.tail.lon),
        warnDistM,
        alertedAtMs: alertInfo ? alertInfo.lastVoiceAtMs : null,
      });
    }
    const clusteredHz = new Set<string>();
    for (const [, entry] of this.heldClusters) {
      for (const memberHz of entry.cluster.hzs) clusteredHz.add(memberHz);
    }
    for (const [, fast] of this.heldFastHazards) {
      if (fast.expiresAtMs <= nowMs || clusteredHz.has(fast.id)) continue;
      const lvl = levelOf({ kind: fast.type, gradual: fast.gradual });
      const hazardPos = { lat: fast.lat, lon: fast.lon };
      const proj = this.lastMatch.path
        ? this.matcher.index().projectOnPath(this.lastMatch.path, hazardPos)
        : null;
      const alertInfo = this.alertedTargets.get(fast.id);
      out.push({
        ref: fast.id,
        home: fast.home,
        lvl,
        head: hazardPos,
        tail: hazardPos,
        way: fast.way,
        dir: fast.dir,
        layer: fast.layer,
        alongPathM: proj ? proj.alongM : null,
        distanceM: haversineDistanceM(pos.lat, pos.lon, fast.lat, fast.lon),
        warnDistM: warningDistanceM(this.lastSpeedMs, this.snap.profile, lvl),
        alertedAtMs: alertInfo ? alertInfo.lastVoiceAtMs : null,
      });
    }
    return out;
  }

  private persistHazardCache(): Promise<void> {
    return this.adapters.storage.saveHazardCache({
      clusters: [...this.heldClusters.values()],
      fast: [...this.heldFastHazards.values()],
    });
  }

  private enqueueAndPublish(event: Event): void {
    const stage = this.adapters.stage.stage;
    const topic =
      event.type === 'HARD_BRAKE' ||
      event.type === 'STOPPED' ||
      event.type === 'CRASH' ||
      event.type === 'RESUMED'
        ? topics.evt(stage, event.gh5)
        : topics.ruleEvtState(stage);

    const entry: OutboxEntry = {
      topic,
      event,
      queuedAtMs: this.adapters.clock.nowMs(),
    };

    if (this.outbox.length >= config.outbox.max) {
      this.outbox.shift();
    }
    this.outbox.push(entry);
    void this.adapters.storage.saveOutbox([...this.outbox]);
    this.update({
      debug: {
        ...this.snap.debug,
        outboxCount: this.outbox.length,
      },
    });

    if (this.adapters.messaging.status() === 'connected') {
      void this.flushOutbox();
    }
  }

  async flushOutbox(): Promise<void> {
    if (this.flushingOutbox) return;
    if (this.adapters.messaging.status() !== 'connected') return;
    this.flushingOutbox = true;
    try {
      while (this.outbox.length > 0 && this.adapters.messaging.status() === 'connected') {
        const next = this.outbox[0];
        if (!next) break;
        await this.adapters.messaging.publishEvent(next.topic, next.event);
        if (this.outbox[0] === next) this.outbox.shift();
        await this.adapters.storage.saveOutbox([...this.outbox]);
        this.update({
          debug: {
            ...this.snap.debug,
            outboxCount: this.outbox.length,
          },
        });
      }
    } catch {
      // Kept in outbox for retry on reconnect.
    } finally {
      this.flushingOutbox = false;
    }
  }

  private handleNetworkStatus(online: boolean, status: EngineSnapshot['connectionStatus']): void {
    const connected = online && status === 'connected';
    const wasOffline = this.offlineSinceMs !== null;
    const nowMs = this.adapters.clock.nowMs();

    if (!connected && !wasOffline) {
      this.offlineSinceMs = nowMs;
      this.netFaultPlayedForOutage = false;
      this.lastNetFaultPlayedAtMs = null;
      this.startNetFaultTimer();
    } else if (connected && wasOffline) {
      const outageMs = this.offlineSinceMs !== null ? nowMs - this.offlineSinceMs : 0;
      this.offlineSinceMs = null;
      if (this.netFaultTimer) {
        clearInterval(this.netFaultTimer);
        this.netFaultTimer = null;
      }
      if (outageMs > config.net.faultAfterS * 1000) {
        this.adapters.audio.play({ clipId: 'net_back', priority: 'status' });
      }
      void this.flushOutbox();
    }

    this.update({
      isOnline: online,
      connectionStatus: status,
    });
  }

  private startNetFaultTimer(): void {
    if (this.netFaultTimer) {
      clearInterval(this.netFaultTimer);
    }
    const check = (): void => {
      if (this.offlineSinceMs === null) return;
      const nowMs = this.adapters.clock.nowMs();
      const elapsedS = (nowMs - this.offlineSinceMs) / 1000;
      const isDriving = this.snap.screen === 'drive' || this.snap.screen === 'beacon';
      if (isDriving && elapsedS >= config.net.faultAfterS && this.snap.speedKmh > 0) {
        const dueAgain =
          this.lastNetFaultPlayedAtMs === null ||
          (nowMs - this.lastNetFaultPlayedAtMs) / 1000 >= config.net.repeatS;
        if (!this.netFaultPlayedForOutage || dueAgain) {
          this.netFaultPlayedForOutage = true;
          this.lastNetFaultPlayedAtMs = nowMs;
          this.adapters.audio.play({ clipId: 'net_lost', priority: 'status', tone: 'fault' });
        }
      }
    };
    this.netFaultTimer = setInterval(check, 2000);
  }

  private async handleVisibilityChange(visible: boolean): Promise<void> {
    const nowMs = this.adapters.clock.nowMs();
    if (!visible) {
      this.hiddenAtMs = nowMs;
      this.adapters.audio.setBeepInterval(null);
      return;
    }

    const isDriving =
      this.snap.screen === 'drive' ||
      this.snap.screen === 'beacon' ||
      this.snap.screen === 'are_you_ok' ||
      this.snap.screen === 'sos' ||
      this.snap.screen === 'mount_check';
    if (!isDriving) return;

    const wakeRes = await this.adapters.wakeLock.acquire();
    if (this.adapters.messaging.status() !== 'connected') {
      this.connectMessaging();
    }
    const hiddenDurationS = this.hiddenAtMs !== null ? (nowMs - this.hiddenAtMs) / 1000 : 0;
    this.hiddenAtMs = null;

    if (hiddenDurationS > config.paused.afterS) {
      this.adapters.audio.play({ clipId: 'paused', priority: 'status', tone: 'fault' });
      this.update({ pausedNotice: true, wakeLockFallback: wakeRes.fallback });
    } else {
      this.update({ wakeLockFallback: wakeRes.fallback });
    }
  }

  private fogFromFirstReading(visM: number): FogHysteresisState {
    return visM <= config.fog.onM
      ? { fogMode: true, clearSinceMs: null }
      : { fogMode: false, clearSinceMs: null };
  }

  private async refreshVisibility(force: boolean): Promise<void> {
    if (!this.lastPos) return;
    if (!force && this.snap.visibilitySetting !== 'auto') return;
    const seq = ++this.visFetchSeq;
    const result = await this.adapters.visibility.fetchVisibility(this.lastPos);
    if (seq !== this.visFetchSeq) return;
    if (!result) {
      if (this.snap.visibilitySetting === 'auto' && !this.fogFromReading) {
        this.applyVisibility(config.vis.defaultM, 'default', null, this.adapters.clock.nowMs());
      }
      return;
    }
    this.applyVisibility(result.visM, 'forecast', result.fetchedAtMs, this.adapters.clock.nowMs());
  }

  private applyVisibility(
    visM: number,
    source: 'forecast' | 'user' | 'default',
    fetchedAtMs: number | null,
    nowMs: number,
  ): void {
    const prevFog = this.fogState.fogMode;
    if (source === 'default') {
      this.fogState = this.fogFromFirstReading(visM);
    } else if (!this.fogFromReading) {
      this.fogFromReading = true;
      this.fogState = this.fogFromFirstReading(visM);
    } else {
      this.fogState = stepFogHysteresis(this.fogState, visM, nowMs);
    }
    const fogChanged = this.fogState.fogMode !== prevFog;
    const isDriving = this.snap.screen === 'drive' || this.snap.screen === 'beacon';
    if (fogChanged) {
      const clipId = this.fogState.fogMode ? 'fog_on' : 'fog_off';
      if (isDriving) {
        this.adapters.audio.play({ clipId, priority: 'status' });
      } else {
        this.pendingFogClip = clipId;
      }
    }
    const safeSpeedKmh = vsafeKmh(visM, this.snap.profile, this.getSpeedLimitKmh());
    this.update({
      visibilityM: visM,
      visibilitySource: source,
      visibilityFetchedAtMs: fetchedAtMs,
      visibilityPending: false,
      fogMode: this.fogState.fogMode,
      safeSpeedKmh,
      speedAmberWarning: this.snap.speedKmh > safeSpeedKmh + 5,
    });
  }

  private clearMessagingRetry(): void {
    if (this.messagingRetryTimer) {
      clearTimeout(this.messagingRetryTimer);
      this.messagingRetryTimer = null;
    }
    this.messagingRetryAttempt = 0;
  }

  /** First connect can fail on a phone even when the page loaded; keep trying while Drive Mode is on. */
  private connectMessaging(): void {
    if (this.messagingRetryTimer) {
      clearTimeout(this.messagingRetryTimer);
      this.messagingRetryTimer = null;
    }
    void this.adapters.messaging.connect().then(
      () => {
        this.messagingRetryAttempt = 0;
        void this.flushOutbox();
      },
      () => this.scheduleMessagingRetry(),
    );
  }

  private scheduleMessagingRetry(): void {
    if (!this.messagingWanted || this.messagingRetryTimer) return;
    const steps = config.reconnect.backoffS;
    const baseS = steps[Math.min(this.messagingRetryAttempt, steps.length - 1)] ?? 15;
    this.messagingRetryAttempt += 1;
    this.messagingRetryTimer = setTimeout(() => {
      this.messagingRetryTimer = null;
      if (this.messagingWanted) this.connectMessaging();
    }, baseS * 1000);
  }

  destroy(): void {
    this.messagingWanted = false;
    this.clearMessagingRetry();
    this.adapters.location.stopRouteReplay();
    this.stopDriveTimersAndSensors();
    this.unsubMessagingMsg?.();
    this.unsubMessagingStatus?.();
    this.unsubNetwork?.();
    this.unsubVisibility?.();
    this.unsubPageHide?.();
    this.unsubReducedMotion?.();
    this.releaseTabLock?.();
  }
}
