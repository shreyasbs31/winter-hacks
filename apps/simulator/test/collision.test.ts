import { describe, expect, it } from 'vitest';
import { collideIfGapClosed, gapM } from '../src/collision';

describe('collision rule', () => {
  it('FR-SIM-02 collision when gap reaches zero; impact speed is the speed difference', () => {
    const leader = { sM: 100, speedMs: 0, crashed: true };
    const follower = { sM: 100, speedMs: 18, crashed: false };
    expect(gapM(leader, follower)).toBe(0);
    const hit = collideIfGapClosed(leader, follower);
    expect(hit).not.toBeNull();
    expect(hit?.impactMs).toBe(18);
  });

  it('FR-SIM-02 no collision while the gap is positive', () => {
    const hit = collideIfGapClosed(
      { sM: 50, speedMs: 10, crashed: false },
      { sM: 40, speedMs: 20, crashed: false },
    );
    expect(hit).toBeNull();
  });

  it('FR-SIM-02 a crashed follower is already an obstacle and does not collide again', () => {
    const hit = collideIfGapClosed(
      { sM: 10, speedMs: 0, crashed: true },
      { sM: 10, speedMs: 0, crashed: true },
    );
    expect(hit).toBeNull();
  });
});
