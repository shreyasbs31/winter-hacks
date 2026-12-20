import { useSyncExternalStore } from 'react';
import type { ConsoleSession, ConsoleSnapshot } from './console-session';

export function useConsole(session: ConsoleSession): ConsoleSnapshot {
  return useSyncExternalStore(
    (onStoreChange) => session.subscribe(onStoreChange),
    () => session.snapshot(),
    () => session.snapshot(),
  );
}
