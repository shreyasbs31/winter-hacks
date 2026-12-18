import type { AlertLevel } from '@kohra/core/contracts';
import type { HeldFastHazard } from '../src/engine';

export function mockLevelOf({ type, gradual }: HeldFastHazard): AlertLevel {
  if (type === 'HARD_BRAKE') return 'AMBER';
  if (type === 'STOPPED') return gradual ? 'AMBER' : 'RED';
  return 'RED_PLUS';
}
