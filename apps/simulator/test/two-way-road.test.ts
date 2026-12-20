import { describe, expect, it } from 'vitest';
import { twoWayRoad } from '../src/scenarios';
import { buildFixtureRoad, FIXTURE_START } from '../src/fixtures';
import { runWorld } from '../src/world';

const fixtureScenario = {
  ...twoWayRoad,
  startLat: FIXTURE_START.lat,
  startLon: FIXTURE_START.lon,
  headingDeg: 0,
};

describe('Two-way road', () => {
  it('FR-SIM-04 two-way-road opposite direction stays silent', async () => {
    const tiles = buildFixtureRoad('two-way').tiles;
    const result = await runWorld({
      scenario: fixtureScenario,
      tiles,
      seed: 4,
      adoption: 100,
      kohra: true,
    });
    expect(result.oppositeAlerts).toBe(0);
    expect(result.sameDirAlerts).toBeGreaterThan(0);
  }, 120_000);
});
