export interface CollisionBody {
  readonly sM: number;
  readonly speedMs: number;
  readonly crashed: boolean;
}

export interface CollisionHit {
  readonly impactMs: number;
}

/**
 * FR-SIM-02: a collision happens when a follower's gap reaches zero.
 * Impact speed is the speed difference. Point vehicles: gap = leader.s - follower.s.
 */
export function gapM(leader: CollisionBody, follower: CollisionBody): number {
  return leader.sM - follower.sM;
}

export function collideIfGapClosed(
  leader: CollisionBody,
  follower: CollisionBody,
): CollisionHit | null {
  if (follower.crashed) return null;
  if (gapM(leader, follower) > 0) return null;
  return { impactMs: Math.abs(follower.speedMs - leader.speedMs) };
}
