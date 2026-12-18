import { useCallback, useSyncExternalStore } from 'react';
import type { DriveEngine } from '../engine';

export function useDrive(engine: DriveEngine) {
  const subscribe = useCallback((listener: () => void) => engine.subscribe(listener), [engine]);
  const snapshot = useCallback(() => engine.snapshot(), [engine]);
  return useSyncExternalStore(subscribe, snapshot);
}
