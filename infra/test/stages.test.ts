import { readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadStage, stageFilePath } from '../lib/stage';

const stagesDir = dirname(stageFilePath('dev'));
const stageNames = readdirSync(stagesDir)
  .filter((f) => f.endsWith('.json'))
  .map((f) => f.replace(/\.json$/, ''));

describe('stage files', () => {
  it.each(stageNames)('NFR-11 stages/%s.json parses with the stage schema', (name) => {
    expect(loadStage(name).stage).toBe(name);
  });

  it('NFR-11 dev and demo stage files exist and run in ap-south-1', () => {
    expect(stageNames).toEqual(expect.arrayContaining(['dev', 'demo', 'local']));
    for (const name of stageNames) expect(loadStage(name).region).toBe('ap-south-1');
  });

  it('NFR-11 an unknown stage name is rejected before any file is read', () => {
    expect(() => loadStage('../secrets')).toThrow();
    expect(join(stagesDir, 'dev.json')).toBe(stageFilePath('dev'));
  });
});
