import { StageConfig } from '@kohra/core/contracts';
import { describe, expect, it } from 'vitest';
import demoStageRaw from '../../../stages/demo.json';
import devStageRaw from '../../../stages/dev.json';
import { loadActiveStage, loadTestAreas } from '../src/adapters/stage';
import sbxShreyasStageRaw from '../../../stages/sbx-shreyas.json';

describe('test areas', () => {
  it('FR-SIM-10 keeps the Manipal campus box on dev and demo', () => {
    for (const raw of [devStageRaw, demoStageRaw]) {
      const ids = loadTestAreas(StageConfig.parse(raw)).map((area) => area.id);
      expect(ids).toEqual(['manipal-campus']);
    }
  });

  it('FR-SIM-10 loads no test box when the stage turns test areas off', () => {
    const stage = StageConfig.parse({ ...devStageRaw, testAreas: false });
    expect(loadTestAreas(stage)).toEqual([]);
  });

  it('FR-WEB-01 sandbox stage files load instead of falling back to local', () => {
    expect(loadActiveStage('sbx-shreyas', null).stage).toBe('sbx-shreyas');
    expect(loadActiveStage('sbx-shreyas', null).testAreas).toBe(
      StageConfig.parse(sbxShreyasStageRaw).testAreas,
    );
  });
});
