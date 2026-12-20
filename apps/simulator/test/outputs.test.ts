import { describe, expect, it } from 'vitest';
import { config } from '@kohra/core/contracts';
import { buildTable, formatSummary, toCsv, SIMULATION_ESTIMATE } from '../src/outputs';
import { parseSimpleYaml } from '../src/yaml';
import { loadScenario } from '../src/scenarios';

describe('outputs and scenarios', () => {
  it('FR-SIM-07 results are labelled simulation estimate', () => {
    const table = buildTable('replay-nuh', 1, [
      {
        scenario: 'replay-nuh',
        adoption: 0,
        seed: 1,
        collisions: 4,
        meanImpactMs: 12,
        stoppedSafely: 0,
        meanLeadTimeS: 0,
        meanAlertLatencyMs: 0,
        clusters: 0,
      },
    ]);
    expect(table.label).toBe(SIMULATION_ESTIMATE);
    expect(formatSummary(table)).toContain(SIMULATION_ESTIMATE);
    expect(toCsv(table)).toContain(SIMULATION_ESTIMATE);
  });

  it('FR-SIM-04 P0 scenarios load from YAML and Replay Nuh uses config.sim.replayVisM', () => {
    const fields = parseSimpleYaml('id: replay-nuh\nvisibilityM: 15\n');
    expect(fields.id).toBe('replay-nuh');
    expect(loadScenario('replay-nuh').visibilityM).toBe(config.sim.replayVisM);
    expect(loadScenario('city-red-lights').id).toBe('city-red-lights');
    expect(loadScenario('two-way-road').id).toBe('two-way-road');
  });
});
