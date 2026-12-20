import { describe, expect, it } from 'vitest';
import { collideIfGapClosed } from '../src/collision';
import { loadScenario } from '../src/scenarios';
import { loadScenarioTiles } from '../src/tiles';
import { runWorld } from '../src/world';
import { parseCliArgs } from '../src/cli';

async function run(scenarioId: string, seed: number, adoption: number, kohra: boolean) {
  const scenario = loadScenario(scenarioId);
  const tiles = loadScenarioTiles(scenario).tiles;
  return runWorld({ scenario, tiles, seed, adoption, kohra });
}

describe('simulator', () => {
  it('FR-SIM-02 collision when gap reaches zero records impact speed as the speed difference', () => {
    const hit = collideIfGapClosed(
      { sM: 10, speedMs: 0, crashed: true },
      { sM: 10, speedMs: 18, crashed: false },
    );
    expect(hit).toEqual({ impactMs: 18 });
    expect(
      collideIfGapClosed(
        { sM: 12, speedMs: 0, crashed: true },
        { sM: 10, speedMs: 18, crashed: false },
      ),
    ).toBeNull();
  });

  it('FR-SIM-01 Replay Nuh loads the Nuh expressway tiles when the chain matches', () => {
    const loaded = loadScenarioTiles(loadScenario('replay-nuh'));
    expect(loaded.source).toBe('data');
    expect(loaded.startGh5).toBe('tsyzg');
    expect(loaded.tiles.length).toBeGreaterThan(0);
    expect(loaded.tiles.length).toBeLessThan(20);
  });

  it('FR-SIM-04 city-red-lights and two-way-road load real road tiles', () => {
    const city = loadScenarioTiles(loadScenario('city-red-lights'), { allowFixture: false });
    const twoWay = loadScenarioTiles(loadScenario('two-way-road'), { allowFixture: false });
    expect(city.source).toBe('data');
    expect(twoWay.source).toBe('data');
    expect(city.startGh5).toBe('tek3p');
    expect(twoWay.startGh5).toBe('tsyzg');
  }, 120_000);

  it('FR-SIM-01 Replay Nuh at 15 m visibility and 0% adoption produces a chain collision', async () => {
    const result = await run('replay-nuh', 1, 0, false);
    expect(result.collisions).toBeGreaterThan(0);
    expect(result.eventsSimFlagged).toBe(true);
  }, 120_000);

  it('FR-SIM-04 city-red-lights stays silent at expected signals', async () => {
    const result = await run('city-red-lights', 1, 100, true);
    expect(result.unexpectedStopAlerts).toBe(0);
  }, 120_000);

  it('FR-SIM-04 two-way-road opposite direction stays silent', async () => {
    const result = await run('two-way-road', 1, 100, true);
    expect(result.oppositeAlerts).toBe(0);
  }, 120_000);

  it('FR-SIM-05 the same seed reproduces the same collision count', async () => {
    const a = await run('replay-nuh', 7, 30, true);
    const b = await run('replay-nuh', 7, 30, true);
    expect(a.collisions).toBe(b.collisions);
    expect(a.impactSpeedsMs).toEqual(b.impactSpeedsMs);
  }, 180_000);

  it('FR-SIM-05 batch CLI accepts --scenario and --seeds', () => {
    expect(parseCliArgs(['batch', '--scenario', 'replay-nuh', '--seeds', '3'])).toMatchObject({
      command: 'batch',
      scenario: 'replay-nuh',
      seeds: 3,
    });
  });
});
