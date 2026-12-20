import { config, type StageConfig } from '@kohra/core/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { encodeGeohash5, neighbors9 } from '../src/adapters/geohash';
import { DriveEngine } from '../src/engine/drive-engine';
import type {
  AudioRequest,
  EngineAdapters,
  PersistedDriveData,
  RawGpsFix,
} from '../src/engine/ports';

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

function gpsClips(plays: readonly AudioRequest[]): readonly string[] {
  return plays
    .map((play) => play.clipId)
    .filter((clipId) => clipId === 'gps_lost' || clipId === 'gps_back');
}

async function flushGps(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
}

function createHarness(): {
  readonly engine: DriveEngine;
  readonly plays: AudioRequest[];
  nowMs: number;
  advance(ms: number): Promise<void>;
  fix(accM: number, tMs?: number): Promise<void>;
} {
  const plays: AudioRequest[] = [];
  let nowMs = 1_700_000_000_000;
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
      play: (request) => {
        plays.push(request);
      },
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
      fetchVisibility: () => Promise.resolve(null),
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
    plays,
    get nowMs() {
      return nowMs;
    },
    set nowMs(value: number) {
      nowMs = value;
    },
    async advance(ms: number) {
      nowMs += ms;
      await vi.advanceTimersByTimeAsync(ms);
    },
    async fix(accM: number, tMs = nowMs) {
      const raw: RawGpsFix = {
        lat: 13.3525,
        lon: 74.7928,
        accM,
        speedMs: 8,
        headingDeg: 90,
        tMs,
      };
      engine.handleGpsFix(raw);
      await flushGps();
    },
  };
}

describe('GPS fault audio', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('FR-RES-01 a 12 s GPS gap pauses warnings without speaking No GPS or GPS is back', async () => {
    vi.useFakeTimers();
    const harness = createHarness();
    await harness.engine.init();
    await harness.engine.startDrive();
    await harness.fix(8);
    await harness.advance((config.gps.degradedGapS + config.gps.lostAfterS + 1) * 1000);
    expect(harness.engine.snapshot().gpsHealth).toBe('lost');
    expect(gpsClips(harness.plays)).toEqual([]);
    await harness.fix(8);
    expect(harness.engine.snapshot().gpsHealth).toBe('ok');
    expect(gpsClips(harness.plays)).toEqual([]);
    harness.engine.destroy();
  });

  it('FR-RES-01 GPS lost for 30 s speaks No GPS, then GPS is back on recovery', async () => {
    vi.useFakeTimers();
    const harness = createHarness();
    await harness.engine.init();
    await harness.engine.startDrive();
    await harness.fix(8);
    await harness.advance((config.gps.degradedGapS + config.gps.announceAfterS) * 1000);
    expect(harness.engine.snapshot().gpsHealth).toBe('lost');
    expect(gpsClips(harness.plays)).toEqual(['gps_lost']);
    const lostPlay = harness.plays.find((play) => play.clipId === 'gps_lost');
    expect(lostPlay?.tone).toBe('fault');
    await harness.fix(8);
    expect(gpsClips(harness.plays)).toEqual(['gps_lost', 'gps_back']);
    harness.engine.destroy();
  });

  it('FR-RES-01 accuracy worse than 50 m for 12 s stays silent, 30 s speaks once', async () => {
    vi.useFakeTimers();
    const harness = createHarness();
    await harness.engine.init();
    await harness.engine.startDrive();
    await harness.fix(80);
    await harness.advance(12_000);
    await harness.fix(80);
    expect(harness.engine.snapshot().gpsHealth).toBe('lost');
    expect(gpsClips(harness.plays)).toEqual([]);
    await harness.fix(8);
    expect(gpsClips(harness.plays)).toEqual([]);

    await harness.fix(80);
    await harness.advance(30_000);
    await harness.fix(80);
    expect(gpsClips(harness.plays)).toEqual(['gps_lost']);
    await harness.fix(8);
    expect(gpsClips(harness.plays)).toEqual(['gps_lost', 'gps_back']);
    harness.engine.destroy();
  });

  it('FR-RES-01 a late GPS timestamp does not toggle No GPS and GPS is back', async () => {
    vi.useFakeTimers();
    const harness = createHarness();
    await harness.engine.init();
    await harness.engine.startDrive();
    await harness.fix(8);
    expect(harness.engine.snapshot().gpsHealth).toBe('ok');

    for (let i = 0; i < 12; i += 1) {
      await harness.advance(1000);
      await harness.fix(8, harness.nowMs - 60_000);
    }
    expect(harness.engine.snapshot().gpsHealth).toBe('lost');
    expect(harness.engine.snapshot().hasLocation).toBe(true);
    expect(gpsClips(harness.plays)).toEqual([]);

    await harness.fix(8);
    expect(harness.engine.snapshot().gpsHealth).toBe('ok');
    expect(gpsClips(harness.plays)).toEqual([]);
    harness.engine.destroy();
  });

  it('FR-RES-01 a GPS timestamp 2 s behind the phone clock stays healthy', async () => {
    vi.useFakeTimers();
    const harness = createHarness();
    await harness.engine.init();
    await harness.engine.startDrive();
    await harness.fix(8, harness.nowMs - 2000);
    await harness.advance(1000);
    await harness.fix(8, harness.nowMs - 2000);
    expect(harness.engine.snapshot().gpsHealth).toBe('ok');
    expect(gpsClips(harness.plays)).toEqual([]);
    harness.engine.destroy();
  });

  it('FR-RES-01 GPS lost unlocks the drive controls so the session can end', async () => {
    vi.useFakeTimers();
    const harness = createHarness();
    await harness.engine.init();
    await harness.engine.startDrive();
    for (let i = 0; i < 5; i += 1) {
      await harness.fix(8);
      await harness.advance(1000);
    }
    expect(harness.engine.snapshot().speedKmh).toBeGreaterThan(config.ui.inputLockKmh);
    expect(harness.engine.snapshot().inputLocked).toBe(true);
    await harness.advance((config.gps.degradedGapS + config.gps.lostAfterS + 1) * 1000);
    expect(harness.engine.snapshot().gpsHealth).toBe('lost');
    expect(harness.engine.snapshot().inputLocked).toBe(false);
    harness.engine.destroy();
  });

  it('FR-RES-01 a new Start after GPS lost shows Finding GPS, not No GPS', async () => {
    vi.useFakeTimers();
    const harness = createHarness();
    await harness.engine.init();
    await harness.engine.startDrive();
    await harness.fix(8);
    await harness.advance((config.gps.degradedGapS + config.gps.lostAfterS + 1) * 1000);
    expect(harness.engine.snapshot().gpsHealth).toBe('lost');
    await harness.engine.endDrive();
    await harness.engine.startDrive();
    expect(harness.engine.snapshot().gpsHealth).toBe('ok');
    expect(harness.engine.snapshot().hasLocation).toBe(false);
    harness.engine.destroy();
  });
});
