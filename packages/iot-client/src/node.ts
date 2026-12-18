import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { StageConfig } from '@kohra/core/contracts';

const stagesDir = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'stages');

/** Node only (tools, simulator): reads and validates `stages/<stage>.json`. Browsers import the JSON at build time. */
export function loadStageConfig(stage: string): StageConfig {
  const cfg = StageConfig.parse(JSON.parse(readFileSync(join(stagesDir, `${stage}.json`), 'utf8')));
  if (cfg.stage !== stage) throw new Error(`stages/${stage}.json declares stage "${cfg.stage}"`);
  return cfg;
}
