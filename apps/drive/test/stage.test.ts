import { StageConfig } from '@kohra/core/contracts';
import { describe, expect, it } from 'vitest';
import demoStageRaw from '../../../stages/demo.json';
import devStageRaw from '../../../stages/dev.json';
import { loadTestAreas } from '../src/adapters/stage';

describe('test areas', () => {
  it('FR-SIM-10 keeps the Manipal campus box on dev and demo', () => {
    for (const raw of [devStageRaw, demoStageRaw]) {
      const ids = loadTestAreas(StageConfig.parse(raw)).map((area) => area.id);
      expect(ids).toEqual(['manipal-campus', 'muhir-home-test']);
    }
  });

  it('FR-SIM-10 loads no test box when the stage turns test areas off', () => {
    const stage = StageConfig.parse({ ...devStageRaw, testAreas: false });
    expect(loadTestAreas(stage)).toEqual([]);
  });
});
