import { describe, expect, it } from 'vitest';
import { replayNuh } from '../src/scenarios';
import { buildFixtureRoad, FIXTURE_START } from '../src/fixtures';
import { runWorld } from '../src/world';

describe('simulated flags', () => {
  it('FR-SIM-03 equipped Replay Nuh events carry flags.sim true', async () => {
    const tiles = buildFixtureRoad('motorway').tiles;
    const result = await runWorld({
      scenario: {
        ...replayNuh,
        startLat: FIXTURE_START.lat,
        startLon: FIXTURE_START.lon,
        headingDeg: 0,
        durationS: 20,
      },
      tiles,
      seed: 2,
      adoption: 100,
      kohra: true,
    });
    expect(result.eventsSimFlagged).toBe(true);
  }, 60_000);
});
