import { describe, expect, it } from 'vitest';
import { cityRedLights } from '../src/scenarios';
import { buildFixtureRoad, FIXTURE_START } from '../src/fixtures';
import { runWorld } from '../src/world';

const fixtureScenario = {
  ...cityRedLights,
  startLat: FIXTURE_START.lat,
  startLon: FIXTURE_START.lon,
  headingDeg: 0,
};

describe('City red lights', () => {
  it('FR-SIM-04 city-red-lights produces zero unexpected-stop alerts', async () => {
    const tiles = buildFixtureRoad('city').tiles;
    const result = await runWorld({
      scenario: fixtureScenario,
      tiles,
      seed: 3,
      adoption: 100,
      kohra: true,
    });
    expect(result.unexpectedStopAlerts).toBe(0);
    expect(result.sameDirAlerts).toBe(0);
    expect(result.collisions).toBe(0);
  }, 120_000);
});
