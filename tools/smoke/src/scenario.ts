import {
  Event,
  Gh5,
  Hz,
  config,
  td5EventStopped,
  type Event as PhoneEvent,
} from '@kohra/core/contracts';
import { encodeGh5 } from '@kohra/core/match';

type Stopped = Extract<PhoneEvent, { type: 'STOPPED' }>;
type Resumed = Extract<PhoneEvent, { type: 'RESUMED' }>;

/**
 * Arabian Sea, west of the Indian coast. Not the Nuh example (`ttnfv`), not Manipal and not the
 * Yamuna corridor, so a real drive on those routes is not subscribed to this tile (Q25).
 */
export const SMOKE_LAT = 16.5;
export const SMOKE_LON = 68.2;

/** Geohash precision 5, the tile id (TD 5). */
export function geohash5(lat: number, lon: number): string {
  return Gh5.parse(encodeGh5(lat, lon));
}

export const SMOKE_TILE = geohash5(SMOKE_LAT, SMOKE_LON);

/**
 * Metres along the TD 5 road. Each millisecond is one metre, so a retry a second later is a new
 * place (`rel.placeMergeM` is 150). The first live smoke left a stop at the example's 1534.2 m.
 */
export function smokeRoadS(now: number): number {
  return 1_000_000 + (now % 5_000_000);
}

/** One id per run, so a retained tile from an earlier smoke is not this hazard. */
export function smokeHz(now: number): string {
  const body = Math.floor(now).toString(36).toUpperCase();
  return Hz.parse(`SMOKE${body}`.padEnd(26, '0').slice(0, 26));
}

export function smokeStopped(now: number): Stopped {
  const parsed = Event.parse({
    ...td5EventStopped,
    hz: smokeHz(now),
    home: SMOKE_TILE,
    gh5: SMOKE_TILE,
    t: now,
    road: { ...td5EventStopped.road, s: smokeRoadS(now) },
    flags: { ...td5EventStopped.flags, sim: true, fog: false, test: false },
  });
  if (parsed.type !== 'STOPPED') throw new Error('smoke STOPPED');
  return parsed;
}

export function smokeResumed(stopped: Stopped, now: number): Resumed {
  const parsed = Event.parse({
    ...stopped,
    type: 'RESUMED',
    seq: stopped.seq + 1,
    t: now,
    spdBefore: null,
    decel: null,
  });
  if (parsed.type !== 'RESUMED') throw new Error('smoke RESUMED');
  return parsed;
}

/**
 * `deploy-dev` runs this package on every merge. The deploy role cannot publish or subscribe
 * (Q47), so the live check stays on a laptop. Exiting here keeps that deploy green.
 */
export function smokeSkipReason(env: NodeJS.ProcessEnv): string | null {
  if (env.GITHUB_ACTIONS === 'true') {
    return 'GitHub Actions uses the deploy role, which cannot publish or subscribe on IoT. Run this on a laptop: pnpm --filter @kohra/smoke run smoke -- --stage dev';
  }
  return null;
}

export const SMOKE_DEADLINE_MS = config.smoke.deadlineS * 1000;
