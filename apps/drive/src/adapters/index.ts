import type { EngineAdapters } from '../engine';
import { createAudioAdapter } from './audio';
import {
  createClockAdapter,
  createLifecycleAdapter,
  createVisibilityAdapter,
  debugAdapter,
  networkAdapter,
  sosAdapter,
} from './browser';
import { createLocationAdapter } from './location';
import { createMessagingAdapter } from './messaging';
import { createMotionAdapter } from './motion';
import { loadActiveStage, loadTestAreas } from './stage';
import { createStorageAdapter } from './storage';
import { createTileStoreAdapter } from './tile-store';
import { createWakeLockAdapter } from './wake-lock';
import { version } from '../../package.json';

export function browserAdapters(): EngineAdapters {
  const stage = loadActiveStage();
  return {
    stage,
    testAreas: loadTestAreas(stage),
    appVersion: version,
    location: createLocationAdapter(),
    motion: createMotionAdapter(),
    tileStore: createTileStoreAdapter(),
    messaging: createMessagingAdapter(stage),
    audio: createAudioAdapter(),
    wakeLock: createWakeLockAdapter(),
    vibrate: {
      vibrate: (pattern) => {
        navigator.vibrate?.(typeof pattern === 'number' ? pattern : [...pattern]);
      },
    },
    storage: createStorageAdapter(),
    network: networkAdapter,
    lifecycle: createLifecycleAdapter(),
    sos: sosAdapter,
    clock: createClockAdapter(stage),
    visibility: createVisibilityAdapter(stage),
    debugConsole: debugAdapter,
  };
}

export function debugRequested(): boolean {
  return new URLSearchParams(window.location.search).get('debug') === '1';
}
