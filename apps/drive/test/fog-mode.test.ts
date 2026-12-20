import { config, type StageConfig } from '@kohra/core/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { encodeGeohash5, neighbors9 } from '../src/adapters/geohash';
import { DriveEngine } from '../src/engine/drive-engine';
import type {
  EngineAdapters,
  PersistedDriveData,
  RawGpsFix,
  VisibilityFetchResult,
} from '../src/engine/ports';
import { getStrings } from '../src/i18n';

const STAGE: StageConfig = {
  stage: 'local',
  region: 'ap-south-1',
  identityPoolId: null,
  iotEndpoint: null,
  userPoolId: null,
  userPoolClientId: null,
  webOrigin: null,
  testAreas: true,
  simulation: true,
  visibilityApiDomain: null,
  incidentApiDomain: null,
};

const PERSISTED: PersistedDriveData = {
  consent: { version: 1, acceptedAtMs: 1 },
  onboarded: true,
  locale: 'en-IN',
  profile: 'CAR',
  visibilitySetting: 'auto',
  contacts: [],
  outbox: [],
  serverOffsetMs: 0,
  driveSession: null,
  debugEnabled: false,
  traces: [],
  hazardCache: { clusters: [], fast: [] },
};

async function flush(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
}

function createHarness(forecast: VisibilityFetchResult | null): {
  readonly engine: DriveEngine;
  nowMs: number;
  setForecast(next: VisibilityFetchResult | null): void;
  advance(ms: number): Promise<void>;
  fix(speedMs?: number): Promise<void>;
} {
  let nowMs = 1_700_000_000_000;
  let current = forecast;
  const adapters: EngineAdapters = {
    stage: STAGE,
    testAreas: [],
    appVersion: '0.0.0',
    location: {
      watch: () => () => undefined,
      startRouteReplay: () => false,
      stopRouteReplay: () => undefined,
      isReplaying: () => false,
    },
    motion: {
      requestPermission: () => Promise.resolve({ granted: false }),
      subscribe: () => () => undefined,
      isSupported: () => false,
    },
    tileStore: {
      getTile: () => Promise.resolve(null),
      getLoadedTiles: () => [],
      listAvailableWays: () => [],
      getTileForWay: () => null,
      clearCache: () => Promise.resolve(),
    },
    messaging: {
      connect: () => Promise.resolve(),
      disconnect: () => Promise.resolve(),
      subscribe: () => Promise.resolve(),
      unsubscribe: () => Promise.resolve(),
      publishEvent: () => Promise.resolve(),
      publishAck: () => Promise.resolve(),
      onMessage: () => () => undefined,
      onStatus: () => () => undefined,
      status: () => 'disconnected',
    },
    audio: {
      unlock: () => Promise.resolve({ unlocked: true }),
      setLocale: () => undefined,
      play: () => undefined,
      setBeepInterval: () => undefined,
      stopAll: () => undefined,
    },
    wakeLock: {
      acquire: () => Promise.resolve({ active: true, fallback: false }),
      release: () => Promise.resolve(),
      isFallbackActive: () => false,
    },
    vibrate: { vibrate: () => undefined },
    storage: {
      loadAll: () => Promise.resolve(PERSISTED),
      saveConsent: () => Promise.resolve(),
      saveOnboarding: () => Promise.resolve(),
      saveLocale: () => Promise.resolve(),
      saveProfile: () => Promise.resolve(),
      saveVisibilitySetting: () => Promise.resolve(),
      saveContacts: () => Promise.resolve(),
      saveOutbox: () => Promise.resolve(),
      saveServerOffset: () => Promise.resolve(),
      saveDriveSession: () => Promise.resolve(),
      saveDebugEnabled: () => Promise.resolve(),
      saveTraces: () => Promise.resolve(),
      saveHazardCache: () => Promise.resolve(),
      wipeAll: () => Promise.resolve(),
    },
    network: {
      isOnline: () => true,
      onChange: () => () => undefined,
    },
    lifecycle: {
      isVisible: () => true,
      onVisibilityChange: () => () => undefined,
      onPageHide: () => () => undefined,
      acquireTabLock: () => Promise.resolve({ acquired: true, release: () => undefined }),
    },
    sos: {
      buildTelHref: () => 'tel:112',
      buildSmsHref: () => 'sms:112',
      openExternalHref: () => undefined,
      shareLocation: () => Promise.resolve(false),
    },
    clock: {
      nowMs: () => nowMs,
      toServerMs: (deviceMs) => deviceMs,
      offsetMs: () => 0,
      restoreOffset: () => undefined,
      refreshOffset: () => Promise.resolve(0),
      nudgeFromServerTs: () => undefined,
    },
    visibility: {
      fetchVisibility: () => Promise.resolve(current),
    },
    debugConsole: {
      loadEruda: () => Promise.resolve(),
      isReducedMotion: () => false,
      onReducedMotionChange: () => () => undefined,
      geohash5: encodeGeohash5,
      neighbors9,
      downloadJson: () => undefined,
    },
  };

  const engine = new DriveEngine(adapters);
  return {
    engine,
    get nowMs() {
      return nowMs;
    },
    set nowMs(value: number) {
      nowMs = value;
    },
    setForecast(next) {
      current = next;
    },
    async advance(ms: number) {
      nowMs += ms;
      await vi.advanceTimersByTimeAsync(ms);
    },
    async fix(speedMs = 8) {
      const raw: RawGpsFix = {
        lat: 13.3525,
        lon: 74.7928,
        accM: 8,
        speedMs,
        headingDeg: 90,
        tMs: nowMs,
      };
      engine.handleGpsFix(raw);
      await flush();
    },
  };
}

describe('Fog Mode and forecast display', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('FR-SPD-04 a clear first forecast turns Fog Mode off at once', async () => {
    vi.useFakeTimers();
    const harness = createHarness({
      visM: 11_080,
      fetchedAtMs: 1_700_000_000_000,
      fromCache: false,
    });
    await harness.engine.init();
    expect(harness.engine.snapshot().visibilityPending).toBe(true);
    expect(harness.engine.snapshot().fogMode).toBe(false);
    await harness.engine.startDrive();
    await harness.fix();
    await flush();
    const snap = harness.engine.snapshot();
    expect(snap.visibilityPending).toBe(false);
    expect(snap.visibilityM).toBe(11_080);
    expect(snap.visibilitySource).toBe('forecast');
    expect(snap.fogMode).toBe(false);
    harness.engine.destroy();
  });

  it('FR-SPD-04 Fog Mode stays on for 15 min after fog, then turns off', async () => {
    vi.useFakeTimers();
    const harness = createHarness({ visM: 80, fetchedAtMs: 1_700_000_000_000, fromCache: false });
    await harness.engine.init();
    await harness.engine.startDrive();
    await harness.fix();
    await flush();
    expect(harness.engine.snapshot().visibilityM).toBe(80);
    expect(harness.engine.snapshot().fogMode).toBe(true);

    harness.setForecast({ visM: 11_080, fetchedAtMs: harness.nowMs, fromCache: false });
    await harness.advance(config.vis.refreshMin * 60_000);
    await flush();
    expect(harness.engine.snapshot().visibilityM).toBe(11_080);
    expect(harness.engine.snapshot().fogMode).toBe(true);

    await harness.advance(config.fog.offHoldMin * 60_000);
    await flush();
    expect(harness.engine.snapshot().fogMode).toBe(false);
    harness.engine.destroy();
  });

  it('FR-SPD-04 a clear forecast after the 1,000 m fallback turns Fog Mode off at once', async () => {
    vi.useFakeTimers();
    const harness = createHarness(null);
    await harness.engine.init();
    await harness.engine.startDrive();
    await harness.fix();
    await flush();
    expect(harness.engine.snapshot().visibilitySource).toBe('default');
    expect(harness.engine.snapshot().visibilityM).toBe(config.vis.defaultM);
    expect(harness.engine.snapshot().fogMode).toBe(true);

    harness.setForecast({ visM: 11_080, fetchedAtMs: harness.nowMs, fromCache: false });
    await harness.advance(config.vis.refreshMin * 60_000);
    await flush();
    expect(harness.engine.snapshot().visibilitySource).toBe('forecast');
    expect(harness.engine.snapshot().visibilityM).toBe(11_080);
    expect(harness.engine.snapshot().fogMode).toBe(false);
    harness.engine.destroy();
  });

  it('FR-SPD-01 a driver visibility setting updates the screen and is not overwritten by Auto', async () => {
    vi.useFakeTimers();
    const harness = createHarness({
      visM: 11_080,
      fetchedAtMs: 1_700_000_000_000,
      fromCache: false,
    });
    await harness.engine.init();
    await harness.engine.setVisibilitySetting(500);
    expect(harness.engine.snapshot().visibilitySetting).toBe(500);
    expect(harness.engine.snapshot().visibilityM).toBe(500);
    expect(harness.engine.snapshot().visibilitySource).toBe('user');
    expect(harness.engine.snapshot().fogMode).toBe(true);

    await harness.engine.startDrive();
    await harness.fix();
    await harness.advance(config.vis.refreshMin * 60_000);
    await flush();
    expect(harness.engine.snapshot().visibilitySetting).toBe(500);
    expect(harness.engine.snapshot().visibilityM).toBe(500);
    expect(harness.engine.snapshot().visibilitySource).toBe('user');
    harness.engine.destroy();
  });

  it('FR-SPD-04 returning to Auto follows the forecast and turns Fog Mode off in clear weather', async () => {
    vi.useFakeTimers();
    const harness = createHarness({
      visM: 11_080,
      fetchedAtMs: 1_700_000_000_000,
      fromCache: false,
    });
    await harness.engine.init();
    await harness.engine.setVisibilitySetting(500);
    expect(harness.engine.snapshot().fogMode).toBe(true);

    await harness.engine.setVisibilitySetting('auto');
    expect(harness.engine.snapshot().visibilitySetting).toBe('auto');
    expect(harness.engine.snapshot().visibilityPending).toBe(true);

    await harness.engine.startDrive();
    await harness.fix();
    await flush();
    const snap = harness.engine.snapshot();
    expect(snap.visibilitySetting).toBe('auto');
    expect(snap.visibilityPending).toBe(false);
    expect(snap.visibilityM).toBe(11_080);
    expect(snap.visibilitySource).toBe('forecast');
    expect(snap.fogMode).toBe(false);
    harness.engine.destroy();
  });

  it('FR-SPD-01 Auto shows a checking state until the forecast or the fallback arrives', () => {
    expect(getStrings('en-IN').drive.visPending).toMatch(/forecast/i);
    expect(getStrings('en-IN').drive.fogPending).toMatch(/weather/i);
    expect(getStrings('hi-IN').drive.visPending.length).toBeGreaterThan(0);
  });
});
