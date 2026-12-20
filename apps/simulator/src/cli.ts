import { config } from '@kohra/core/contracts';
import { loadStageConfig } from '@kohra/iot-client/node';
import { runBatch } from './batch';
import { runLive } from './live';
import { isScenarioId, SCENARIO_IDS } from './scenario';
import { REPO_ROOT } from './tiles';
import { join } from 'node:path';

interface CliArgs {
  readonly command: 'batch' | 'live';
  readonly scenario: string;
  readonly seeds: number;
  readonly adoption: number | null;
  readonly stage: string;
  readonly outDir: string;
}

function usage(): string {
  return [
    'Usage:',
    '  pnpm --filter simulator batch --scenario replay-nuh --seeds 3',
    '  pnpm --filter simulator live --scenario replay-nuh --stage local --adoption 30',
    `  scenarios: ${SCENARIO_IDS.join(', ')}`,
  ].join('\n');
}

function readFlag(argv: readonly string[], name: string): string | undefined {
  const index = argv.indexOf(name);
  if (index === -1) return undefined;
  const value = argv[index + 1];
  if (value === undefined || value.startsWith('-')) {
    throw new Error(`${name} needs a value`);
  }
  return value;
}

export function parseCliArgs(argv: readonly string[]): CliArgs {
  const command = argv[0];
  if (command !== 'batch' && command !== 'live') {
    throw new Error(usage());
  }
  const scenario = readFlag(argv, '--scenario') ?? 'replay-nuh';
  if (!isScenarioId(scenario)) {
    throw new Error(`unknown scenario ${scenario}; P0: ${SCENARIO_IDS.join(', ')}`);
  }
  const seedsRaw = readFlag(argv, '--seeds');
  const seeds =
    seedsRaw === undefined ? (command === 'batch' ? config.sim.batchSeeds : 1) : Number(seedsRaw);
  if (!Number.isInteger(seeds) || seeds < 1) throw new Error('--seeds must be a positive integer');
  const adoptionRaw = readFlag(argv, '--adoption');
  const adoption = adoptionRaw === undefined ? null : Number(adoptionRaw);
  if (adoption !== null && (!Number.isFinite(adoption) || adoption < 0 || adoption > 100)) {
    throw new Error('--adoption must be 0 to 100');
  }
  return {
    command,
    scenario,
    seeds,
    adoption,
    stage: readFlag(argv, '--stage') ?? 'local',
    outDir: readFlag(argv, '--out') ?? join(REPO_ROOT, 'apps', 'simulator', 'out'),
  };
}

export async function main(argv: readonly string[] = process.argv.slice(2)): Promise<number> {
  const cleaned = argv.filter((arg) => arg !== '--');
  if (cleaned.includes('--help') || cleaned.includes('-h') || cleaned.length === 0) {
    console.log(usage());
    return cleaned.length === 0 ? 1 : 0;
  }
  const args = parseCliArgs(cleaned);
  if (args.command === 'batch') {
    await runBatch({
      scenario: args.scenario,
      seeds: args.seeds,
      adoption: args.adoption,
      outDir: args.outDir,
    });
    return 0;
  }
  const stage = loadStageConfig(args.stage);
  await runLive({
    scenarioId: args.scenario,
    adoption: args.adoption ?? 30,
    seed: 1,
    stage,
  });
  return 0;
}

const isEntrypoint =
  process.argv[1] !== undefined &&
  (process.argv[1].endsWith('cli.ts') || process.argv[1].endsWith('cli.js'));

if (isEntrypoint) {
  main().then(
    (code) => {
      process.exitCode = code;
    },
    (err: unknown) => {
      console.error(err instanceof Error ? err.message : String(err));
      process.exitCode = 1;
    },
  );
}
