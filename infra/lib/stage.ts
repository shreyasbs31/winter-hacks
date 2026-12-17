import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { StageConfig, StageName } from '@kohra/core/contracts';

const stagesDir = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'stages');

export function stageFilePath(stage: string): string {
  return join(stagesDir, `${StageName.parse(stage)}.json`);
}

/** Reads and validates `stages/<stage>.json`. No AWS lookups (kickoff rule 4). */
export function loadStage(stage: string): StageConfig {
  const raw: unknown = JSON.parse(readFileSync(stageFilePath(stage), 'utf8'));
  const config = StageConfig.parse(raw);
  if (config.stage !== stage) {
    throw new Error(`stages/${stage}.json declares stage "${config.stage}"`);
  }
  return config;
}
