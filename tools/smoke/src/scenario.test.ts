import { Gh5, Hz, config } from '@kohra/core/contracts';
import { describe, expect, it } from 'vitest';
import {
  SMOKE_TILE,
  geohash5,
  smokeHz,
  smokeResumed,
  smokeSkipReason,
  smokeStopped,
} from './scenario';

describe('smoke scenario', () => {
  it('FR-RLY-03 the smoke tile is a geohash off the test corridors and the event is a simulated STOPPED', () => {
    expect(SMOKE_TILE).toBe(geohash5(16.5, 68.2));
    expect(Gh5.parse(SMOKE_TILE)).toBe('tdbmz');
    expect(geohash5(28.125, 77.16796875)).toBe('tsyzg');
    expect(['ttnfv', 'tsyz8', 'tdm5v', 'tszhr']).not.toContain(SMOKE_TILE);
    const now = 1_766_030_400_123;
    const stopped = smokeStopped(now);
    expect(stopped.type).toBe('STOPPED');
    expect(stopped.home).toBe(SMOKE_TILE);
    expect(stopped.flags.sim).toBe(true);
    expect(stopped.flags.fog).toBe(false);
    expect(stopped.road.s).not.toBe(1534.2);
    const later = smokeStopped(now + 1_000);
    expect(Math.abs(later.road.s - stopped.road.s)).toBeGreaterThan(config.rel.placeMergeM);
    expect(Hz.parse(stopped.hz)).toHaveLength(26);
    const resumed = smokeResumed(stopped, now + 1_000);
    expect(resumed.type).toBe('RESUMED');
    expect(resumed.hz).toBe(stopped.hz);
    expect(resumed.seq).toBe(stopped.seq + 1);
  });

  it('FR-RLY-03 smoke does not run inside GitHub Actions', () => {
    expect(smokeSkipReason({ GITHUB_ACTIONS: 'true' })).toMatch(/deploy role/);
    expect(smokeSkipReason({})).toBeNull();
    expect(smokeHz(1_766_030_400_123)).toMatch(/^[0-9A-Z]{26}$/);
  });
});
