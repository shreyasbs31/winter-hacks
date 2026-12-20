import { readdirSync, readFileSync, statSync, type Stats } from 'node:fs';
import { basename, isAbsolute, join, resolve } from 'node:path';
import type { Event } from '@kohra/core/contracts';
import { parseCliArgs } from './args';
import { formatOverallSummary, formatTraceReport } from './format';
import { findRepoRoot } from './repo';
import { replayTrace } from './replay';
import { loadTestAreas } from './tiles';
import { parseTraceJson } from './trace';

function resolveTracesDir(repoRoot: string, tracesDir: string): string {
  return isAbsolute(tracesDir) ? tracesDir : resolve(repoRoot, tracesDir);
}

function listTraceFiles(dir: string): readonly string[] {
  return readdirSync(dir)
    .filter((name) => name.endsWith('.json'))
    .sort()
    .map((name) => join(dir, name));
}

export function runCli(argv: readonly string[], log: (line: string) => void = console.log): number {
  const { tracesDir } = parseCliArgs(argv);
  const repoRoot = findRepoRoot();
  const tracesPath = resolveTracesDir(repoRoot, tracesDir);
  const tilesDir = join(repoRoot, 'data', 'tiles', 'v1');
  const testAreas = loadTestAreas(join(repoRoot, 'data', 'test-areas.json'));

  let dirStat: Stats;
  try {
    dirStat = statSync(tracesPath);
  } catch {
    log(`traces directory not found: ${tracesPath}`);
    return 1;
  }
  if (!dirStat.isDirectory()) {
    log(`traces path is not a directory: ${tracesPath}`);
    return 1;
  }

  const files = listTraceFiles(tracesPath);
  if (files.length === 0) {
    log(`no JSON traces in ${tracesPath}`);
    log(formatOverallSummary(0, [], 0));
    return 0;
  }

  const allEvents: Event[] = [];
  let nomapCount = 0;
  let failed = 0;

  for (const file of files) {
    try {
      const raw: unknown = JSON.parse(readFileSync(file, 'utf8'));
      const samples = parseTraceJson(raw);
      const result = replayTrace(samples, { tilesDir, testAreas, testAreasEnabled: true });
      log(formatTraceReport(basename(file), result));
      allEvents.push(...result.events);
      nomapCount += result.nomap.length;
    } catch (error) {
      failed += 1;
      const message = error instanceof Error ? error.message : String(error);
      log(`=== ${file} ===`);
      log(`error: ${message}`);
    }
  }

  log(formatOverallSummary(files.length, allEvents, nomapCount));
  return failed > 0 ? 1 : 0;
}

const entry = process.argv[1];
if (entry !== undefined && (entry.endsWith('cli.ts') || entry.endsWith('cli.js'))) {
  process.exitCode = runCli(process.argv.slice(2));
}
