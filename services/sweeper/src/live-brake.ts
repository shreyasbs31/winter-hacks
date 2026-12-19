import { Event, Hz, td5EventStopped, type Event as PhoneEvent } from '@kohra/core/contracts';

type HardBrake = Extract<PhoneEvent, { type: 'HARD_BRAKE' }>;

/**
 * Arabian Sea tile. Not Nuh (`ttnfv`, `tsyz8`), Manipal (`tdm5v`) or Yamuna (`tszhr`).
 * Old smoke stops may still sit on this tile near road `s` 1534.2.
 */
export const LIVE_TILE = 'tdbmz';

/** Metres. Place merge is 150 m, so this stays clear of the TD 5 example at 1534.2. */
const FAR_S = 1_000_000;

export function liveRoadS(now: number): number {
  return FAR_S + (now % 5_000_000);
}

export function liveHz(now: number): string {
  const body = Math.floor(now).toString(36).toUpperCase();
  return Hz.parse(`BRAKE${body}`.padEnd(26, '0').slice(0, 26));
}

/** One simulated hard brake a laptop publishes. The Sweeper, not a RESUMED, clears it. */
export function liveBrake(now: number): HardBrake {
  const parsed = Event.parse({
    ...td5EventStopped,
    type: 'HARD_BRAKE',
    hz: liveHz(now),
    seq: 1,
    ref: null,
    home: LIVE_TILE,
    gh5: LIVE_TILE,
    t: now,
    spdBefore: null,
    road: { ...td5EventStopped.road, s: liveRoadS(now) },
    flags: { ...td5EventStopped.flags, sim: true, fog: false, test: false },
  });
  if (parsed.type !== 'HARD_BRAKE') throw new Error('live hard brake');
  return parsed;
}
