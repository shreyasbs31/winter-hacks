import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { config } from '../contracts';
import { SEED } from '../cluster/test-fixtures';
import {
  brakingOf,
  kmhToMs,
  msToKmh,
  safeSpeedKmh,
  safeSpeedMs,
  stoppingDistanceM,
  type Braking,
} from './index';

const car = brakingOf('CAR');
const heavy = brakingOf('HEAVY');
/** P1 numbers (FR-PRF-04) passed straight into the formula; not a P0 profile. */
const twoWheeler: Braking = {
  reactionS: config.phys.reactionS.TWO_WHEELER,
  brakeMs2: config.phys.brakeMs2.TWO_WHEELER,
};

describe('physics (PRD 13, TD 9.5)', () => {
  it('FR-SPD-02 15 m visibility gives a car 20 km/h (24.7 rounded down)', () => {
    expect(msToKmh(safeSpeedMs(15, car))).toBeCloseTo(24.7, 1);
    expect(safeSpeedKmh(15, car, null)).toBe(20);
  });

  it.each([
    [15, 20, 15, 20],
    [25, 35, 25, 30],
    [50, 55, 45, 50],
    [100, 90, 70, 80],
  ])('FR-SPD-02 PRD 13 table: %i m gives Car %i, Heavy %i, two-wheeler %i', (vis, c, h, tw) => {
    expect(safeSpeedKmh(vis, car, null)).toBe(c);
    expect(safeSpeedKmh(vis, heavy, null)).toBe(h);
    expect(safeSpeedKmh(vis, twoWheeler, null)).toBe(tw);
  });

  it('FR-SPD-02 profiles read reaction time and braking from config', () => {
    expect(car).toEqual({
      reactionS: config.phys.reactionS.CAR,
      brakeMs2: config.phys.brakeMs2.CAR,
    });
    expect(heavy).toEqual({
      reactionS: config.phys.reactionS.HEAVY,
      brakeMs2: config.phys.brakeMs2.HEAVY,
    });
  });

  it('FR-SPD-02 rounds down to the advice step', () => {
    for (const vis of [7, 15, 33, 61, 140, 333, 900]) {
      const exact = msToKmh(safeSpeedMs(vis, car));
      const shown = safeSpeedKmh(vis, car, null);
      expect(shown % config.advice.stepKmh).toBe(0);
      expect(shown).toBeLessThanOrEqual(exact);
      expect(exact - shown).toBeLessThan(config.advice.stepKmh);
    }
  });

  it('FR-SPD-02 at exactly the stopping distance of a step, that step is shown', () => {
    for (const braking of [car, heavy, twoWheeler]) {
      for (let kmh = config.advice.stepKmh; kmh <= 300; kmh += config.advice.stepKmh) {
        const exact = stoppingDistanceM(kmhToMs(kmh), braking);
        expect(safeSpeedKmh(exact, braking, null)).toBe(kmh);
        expect(safeSpeedKmh(exact * (1 - 1e-12), braking, null)).toBe(kmh - config.advice.stepKmh);
      }
    }
  });

  it('FR-SPD-02 caps at the mapped speed limit; no limit means no cap', () => {
    expect(safeSpeedKmh(1000, car, 80)).toBe(80);
    expect(safeSpeedKmh(1000, car, null)).toBeGreaterThan(80);
    expect(safeSpeedKmh(25, car, 100)).toBe(35);
  });

  it('FR-SPD-02 the number is not clipped to the spoken range (Q15)', () => {
    expect(safeSpeedKmh(5, heavy, null)).toBe(5);
    expect(safeSpeedKmh(5, heavy, null)).toBeLessThan(config.advice.clipMinKmh);
    expect(safeSpeedKmh(500, car, null)).toBeGreaterThan(config.advice.clipMaxKmh);
    expect(safeSpeedKmh(0, car, null)).toBe(0);
  });

  it('FR-SPD-02 a car at 80 km/h needs about 83 m to stop', () => {
    expect(stoppingDistanceM(kmhToMs(80), car)).toBeCloseTo(83, 0);
  });

  it('FR-SPD-02 safe speed is the speed whose stopping distance equals the visibility', () => {
    for (const vis of [1, 15, 100, 1234.5]) {
      expect(stoppingDistanceM(safeSpeedMs(vis, car), car)).toBeCloseTo(vis, 9);
      expect(stoppingDistanceM(safeSpeedMs(vis, heavy), heavy)).toBeCloseTo(vis, 9);
    }
  });

  it('FR-SPD-02 TD 21 invariant 5: safe speed rises with visibility and stops within it', async () => {
    const visibility = fc.oneof(
      fc.integer({ min: 0, max: 5000 }),
      fc.double({ min: 0, max: 5000, noNaN: true }),
    );
    await fc.assert(
      fc.property(
        fc.constantFrom(car, heavy),
        visibility,
        visibility,
        fc.option(fc.integer({ min: 5, max: 150 })),
        (braking, a, b, limit) => {
          const [near, far] = a <= b ? [a, b] : [b, a];
          const vNear = safeSpeedKmh(near, braking, limit);
          const vFar = safeSpeedKmh(far, braking, limit);
          expect(vNear).toBeLessThanOrEqual(vFar);
          expect(stoppingDistanceM(kmhToMs(vNear), braking)).toBeLessThanOrEqual(near);
          expect(stoppingDistanceM(kmhToMs(vFar), braking)).toBeLessThanOrEqual(far);
        },
      ),
      { seed: SEED, numRuns: 2000 },
    );
  });
});
