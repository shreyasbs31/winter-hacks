import { StageConfig, type StageConfig as StageConfigType } from '@kohra/core/contracts';
import type { TestAreaBox } from '@kohra/core/match';
import { z } from 'zod';
import demoStageRaw from '../../../../stages/demo.json';
import devStageRaw from '../../../../stages/dev.json';
import localStageRaw from '../../../../stages/local.json';
import sbxMuhirStageRaw from '../../../../stages/sbx-muhir.json';
import sbxShreyasStageRaw from '../../../../stages/sbx-shreyas.json';
import testAreasRaw from '../../../../data/test-areas.json';

const TestAreasSchema = z.array(
  z.strictObject({
    id: z.string().min(1),
    name: z.string().min(1),
    minLat: z.number(),
    maxLat: z.number(),
    minLon: z.number(),
    maxLon: z.number(),
  }),
);

export interface LocationLike {
  readonly protocol: string;
  readonly host: string;
}

const RAW_STAGES: Readonly<Record<string, unknown>> = {
  local: localStageRaw,
  dev: devStageRaw,
  demo: demoStageRaw,
  'sbx-muhir': sbxMuhirStageRaw,
  'sbx-shreyas': sbxShreyasStageRaw,
};

export function resolveStageConfig(rawStage: unknown, loc?: LocationLike | null): StageConfigType {
  const parsed = StageConfig.parse(rawStage);
  if (parsed.brokerUrl && loc && loc.protocol === 'https:' && loc.host.length > 0) {
    return StageConfig.parse({
      ...parsed,
      brokerUrl: `wss://${loc.host}/mqtt`,
    });
  }
  return parsed;
}

export function loadActiveStage(stageName?: string, loc?: LocationLike | null): StageConfigType {
  const envStage: unknown = import.meta.env.VITE_KOHRA_STAGE;
  const chosenName =
    stageName ?? (typeof envStage === 'string' && envStage.length > 0 ? envStage : 'local');
  const raw = RAW_STAGES[chosenName] ?? localStageRaw;
  const browserLoc =
    loc !== undefined
      ? loc
      : typeof window !== 'undefined'
        ? { protocol: window.location.protocol, host: window.location.host }
        : null;
  return resolveStageConfig(raw, browserLoc);
}

export function loadTestAreas(stage: StageConfigType): readonly TestAreaBox[] {
  if (!stage.testAreas) return [];
  const areas = TestAreasSchema.parse(testAreasRaw);
  return areas;
}
