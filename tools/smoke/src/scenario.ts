import {
  Event,
  Gh5,
  Hz,
  config,
  td5EventStopped,
  type Event as PhoneEvent,
} from '@kohra/core/contracts';

type Stopped = Extract<PhoneEvent, { type: 'STOPPED' }>;
type Resumed = Extract<PhoneEvent, { type: 'RESUMED' }>;

/**
 * Arabian Sea, west of the Indian coast. Not the Nuh example (`ttnfv`), not Manipal and not the
 * Yamuna corridor, so a real drive on those routes is not subscribed to this tile (Q25).
 */
export const SMOKE_LAT = 16.5;
export const SMOKE_LON = 68.2;

const BASE = '0123456789bcdefghjkmnpqrstuvwxyz';

/** Geohash precision 5, the tile id (TD 5). */
export function geohash5(lat: number, lon: number): string {
  let latRange: [number, number] = [-90, 90];
  let lonRange: [number, number] = [-180, 180];
  let hash = '';
  let bits = 0;
  let value = 0;
  let even = true;
  while (hash.length < 5) {
    if (even) {
      const mid = (lonRange[0] + lonRange[1]) / 2;
      if (lon >= mid) {
        value = (value << 1) | 1;
        lonRange = [mid, lonRange[1]];
      } else {
        value <<= 1;
        lonRange = [lonRange[0], mid];
      }
    } else {
      const mid = (latRange[0] + latRange[1]) / 2;
      if (lat >= mid) {
        value = (value << 1) | 1;
        latRange = [mid, latRange[1]];
      } else {
        value <<= 1;
        latRange = [latRange[0], mid];
      }
    }
    even = !even;
    bits += 1;
    if (bits === 5) {
      hash += BASE[value] ?? '';
      bits = 0;
      value = 0;
    }
  }
  return Gh5.parse(hash);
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
