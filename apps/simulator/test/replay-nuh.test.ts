import { describe, expect, it } from 'vitest';
import { config } from '@kohra/core/contracts';
import { replayNuh } from '../src/scenarios';
import { buildFixtureRoad, FIXTURE_START } from '../src/fixtures';
import { runWorld } from '../src/world';

const fixtureScenario = {
  ...replayNuh,
  startLat: FIXTURE_START.lat,
  startLon: FIXTURE_START.lon,
  headingDeg: 0,
};

describe('Replay Nuh', () => {
  it('FR-SIM-01 reproduces a chain collision at 15 m visibility with 0% adoption', async () => {
    const tiles = buildFixtureRoad('motorway').tiles;
    const result = await runWorld({
      scenario: { ...fixtureScenario, visibilityM: config.sim.replayVisM },
      tiles,
      seed: 1,
      adoption: 0,
      kohra: false,
    });
    expect(result.collisions).toBeGreaterThanOrEqual(2);
    expect(result.vehicles.some((v) => v.crashed)).toBe(true);
  }, 60_000);

  it('FR-SIM-05 the same seed reproduces the same collision count', async () => {
    const tiles = buildFixtureRoad('motorway').tiles;
    const a = await runWorld({
      scenario: fixtureScenario,
      tiles,
      seed: 7,
      adoption: 0,
      kohra: false,
    });
    const b = await runWorld({
      scenario: fixtureScenario,
      tiles,
      seed: 7,
      adoption: 0,
      kohra: false,
    });
    expect(a.collisions).toBe(b.collisions);
    expect(a.impactSpeedsMs).toEqual(b.impactSpeedsMs);
  }, 60_000);
});
