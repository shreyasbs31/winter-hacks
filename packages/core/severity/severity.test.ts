import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { config } from '../contracts';
import { SEC, SEED, T0 } from '../cluster/test-fixtures';
import { kmhToMs } from '../physics';
import { levelOf, type PlaceBeacon, type PlaceQueueMember, type SeverityPlace } from './index';

const LIVE = T0 + 60 * SEC;
const slow = kmhToMs(config.queue.speedKmh) - 0.5;
const fast = kmhToMs(config.queue.speedKmh);

const b = (
  device: string,
  kind: PlaceBeacon['kind'],
  gradual = false,
  expires = LIVE,
): PlaceBeacon => ({ device, kind, gradual, expires });
const q = (device: string, spd: number, expires = LIVE): PlaceQueueMember => ({
  device,
  spd,
  expires,
});
const place = (beacons: PlaceBeacon[], queue: PlaceQueueMember[] = []): SeverityPlace => ({
  beacons,
  queue,
});

describe('levelOf: PRD 6.4 severity table', () => {
  it('FR-RLY-04 HARD_BRAKE is Amber', () => {
    expect(levelOf({ kind: 'HARD_BRAKE', gradual: false })).toBe('AMBER');
  });

  it('FR-RLY-04 STOPPED is Red', () => {
    expect(levelOf({ kind: 'STOPPED', gradual: false })).toBe('RED');
  });

  it('FR-RLY-04, EC-05 a gradual STOPPED is Amber', () => {
    expect(levelOf({ kind: 'STOPPED', gradual: true })).toBe('AMBER');
  });

  it('FR-RLY-04 CRASH is Red+', () => {
    expect(levelOf({ kind: 'CRASH', gradual: false })).toBe('RED_PLUS');
  });

  it('FR-RLY-04 an emergency team marked on the console is Red+', () => {
    expect(levelOf({ kind: 'TEAM', gradual: false })).toBe('RED_PLUS');
  });

  it('FR-RLY-04 a place takes the highest level among its live hazards', () => {
    expect(levelOf(place([b('A', 'HARD_BRAKE'), b('B', 'STOPPED')]), T0)).toEqual({
      lvl: 'RED',
      kind: 'STOPPED',
    });
    expect(levelOf(place([b('A', 'HARD_BRAKE'), b('B', 'STOPPED'), b('C', 'CRASH')]), T0)).toEqual({
      lvl: 'RED_PLUS',
      kind: 'CRASH',
    });
    expect(levelOf(place([b('A', 'HARD_BRAKE'), b('B', 'HARD_BRAKE')]), T0)).toEqual({
      lvl: 'AMBER',
      kind: 'HARD_BRAKE',
    });
  });

  it('FR-RLY-04 hazards past their own expiry do not count', () => {
    const p = place([b('A', 'CRASH', false, T0 - 1), b('B', 'STOPPED')]);
    expect(levelOf(p, T0)).toEqual({ lvl: 'RED', kind: 'STOPPED' });
    expect(levelOf(place([b('A', 'STOPPED', false, T0)]), T0)).toEqual({
      lvl: 'RED',
      kind: 'STOPPED',
    });
    expect(levelOf(place([b('A', 'STOPPED', false, T0)]), T0 + 1)).toBeNull();
  });

  it('FR-RLY-04, EC-05 a gradual stop becomes Red once a second device stops there', () => {
    expect(levelOf(place([b('A', 'STOPPED', true), b('B', 'STOPPED', true)]), T0)).toEqual({
      lvl: 'RED',
      kind: 'STOPPED',
    });
    expect(levelOf(place([b('A', 'STOPPED', true), b('B', 'HARD_BRAKE')]), T0)).toEqual({
      lvl: 'RED',
      kind: 'STOPPED',
    });
  });

  it('FR-RLY-04, EC-05 a gradual stop becomes Red once a second device queues there', () => {
    expect(levelOf(place([b('A', 'STOPPED', true)], [q('B', slow)]), T0)).toEqual({
      lvl: 'RED',
      kind: 'STOPPED',
    });
  });

  it('FR-RLY-04, EC-05 one gradual stop with no other device stays Amber', () => {
    expect(levelOf(place([b('A', 'STOPPED', true)]), T0)).toEqual({
      lvl: 'AMBER',
      kind: 'STOPPED',
    });
    expect(levelOf(place([b('A', 'STOPPED', true)], [q('B', slow, T0 - 1)]), T0)).toEqual({
      lvl: 'AMBER',
      kind: 'STOPPED',
    });
  });

  it('FR-RLY-04 two phones in one gently stopped vehicle are two devices, so Red (Q39)', () => {
    expect(
      levelOf(place([b('phone-1', 'STOPPED', true), b('phone-2', 'STOPPED', true)]), T0),
    ).toEqual({ lvl: 'RED', kind: 'STOPPED' });
  });

  it('FR-RLY-04, FR-QUE-05 a place with queue members but no live beacon is Amber slow traffic', () => {
    expect(levelOf(place([], [q('B', slow), q('C', fast)]), T0)).toEqual({
      lvl: 'AMBER',
      kind: 'SLOW',
    });
    expect(levelOf(place([b('A', 'STOPPED', false, T0 - 1)], [q('B', slow)]), T0)).toEqual({
      lvl: 'AMBER',
      kind: 'SLOW',
    });
  });

  it('FR-RLY-04, FR-QUE-05 no live beacon and no slow queue member gives no level', () => {
    expect(levelOf(place([]), T0)).toBeNull();
    expect(levelOf(place([], [q('B', fast)]), T0)).toBeNull();
    expect(levelOf(place([], [q('B', slow, T0 - 1)]), T0)).toBeNull();
  });

  it('FR-RLY-04 kind is CRASH, then TEAM, then STOPPED, then HARD_BRAKE', () => {
    const all = [b('A', 'HARD_BRAKE'), b('B', 'STOPPED', true), b('C', 'TEAM'), b('D', 'CRASH')];
    expect(levelOf(place(all), T0)?.kind).toBe('CRASH');
    expect(levelOf(place(all.slice(0, 3)), T0)?.kind).toBe('TEAM');
    expect(levelOf(place(all.slice(0, 2)), T0)?.kind).toBe('STOPPED');
    expect(levelOf(place(all.slice(0, 1)), T0)?.kind).toBe('HARD_BRAKE');
  });

  it('FR-RLY-04, EC-05 TD 21 invariant 13: one gradual STOPPED and no other device is never above Amber', async () => {
    await fc.assert(
      fc.property(
        fc.integer({ min: -700, max: 700 }),
        fc.array(
          fc.tuple(fc.double({ min: 0, max: 40, noNaN: true }), fc.integer({ min: -90, max: 90 })),
          {
            maxLength: 4,
          },
        ),
        (beaconAgeS, ownQueue) => {
          const p = place(
            [b('A', 'STOPPED', true, T0 + beaconAgeS * SEC)],
            ownQueue.map(([spd, ageS]) => q('A', spd, T0 + ageS * SEC)),
          );
          const level = levelOf(p, T0);
          expect(level === null || level.lvl === 'AMBER').toBe(true);
        },
      ),
      { seed: SEED, numRuns: 1000 },
    );
  });
});
