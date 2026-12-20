import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { config } from '@kohra/core/contracts';
import { loadScenario } from './scenarios';
import { loadScenarioTiles } from './tiles';
import { runWorld } from './world';
import {
  buildTable,
  formatSummary,
  rowFromRun,
  writeOutputs,
  type BatchTable,
  type SeedRow,
} from './outputs';

const here = dirname(fileURLToPath(import.meta.url));

export interface BatchOptions {
  readonly scenario: string;
  readonly seeds: number;
  readonly adoption?: number | null;
  readonly outDir?: string;
  readonly allowFixture?: boolean;
}

export async function runBatch(opts: BatchOptions): Promise<BatchTable> {
  const scenario = loadScenario(opts.scenario);
  const loaded = loadScenarioTiles(scenario, { allowFixture: opts.allowFixture ?? true });
  const rows: SeedRow[] = [];
  const levels =
    opts.adoption === undefined || opts.adoption === null
      ? [...config.sim.adoptionLevels]
      : [opts.adoption];
  for (const adoption of levels) {
    for (let i = 0; i < opts.seeds; i += 1) {
      const seed = i + 1;
      const result = await runWorld({
        scenario,
        tiles: loaded.tiles,
        seed,
        adoption,
        kohra: adoption > 0,
      });
      rows.push(rowFromRun(result));
    }
  }
  const table = buildTable(scenario.id, opts.seeds, rows);
  const outDir = opts.outDir ?? join(here, '..', 'out');
  mkdirSync(outDir, { recursive: true });
  writeOutputs(outDir, table);
  console.log(formatSummary(table));
  return table;
}

export type { BatchTable };
