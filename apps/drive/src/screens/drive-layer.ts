import type { EngineSnapshot } from '../engine/state';

export interface DriveLayers {
  readonly alert: boolean;
  readonly map: 'off' | 'shown' | 'under_alert';
}

/** FR-MAP-06: any alert or the Clear flash covers the map, which stays loaded underneath. */
export function driveLayers(
  state: Pick<EngineSnapshot, 'activeAlert' | 'clearFlashActive' | 'mapOpen'>,
): DriveLayers {
  const alert = state.activeAlert !== null || state.clearFlashActive;
  const map = !state.mapOpen ? 'off' : alert ? 'under_alert' : 'shown';
  return { alert, map };
}
