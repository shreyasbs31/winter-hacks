import { StageName } from '@kohra/core/contracts';
import { createDynamoStore } from './adapters/dynamo';
import { createOpenMeteoClient } from './adapters/open-meteo';
import { createVisibilityApiHandler } from './api';
import { createMetrics } from './metrics';
import type { Clock } from './ports';
import type { VisibilityRuntime } from './run';

function required(source: NodeJS.ProcessEnv, key: string): string {
  const value = source[key];
  if (value === undefined || value === '') throw new Error(`missing ${key}`);
  return value;
}

export interface VisibilityEnv {
  readonly stage: string;
  readonly tableName: string;
  readonly region: string;
}

export function readEnv(source: NodeJS.ProcessEnv = process.env): VisibilityEnv {
  return {
    stage: StageName.parse(required(source, 'KOHRA_STAGE')),
    tableName: required(source, 'KOHRA_VISIBILITY_TABLE'),
    region: required(source, 'AWS_REGION'),
  };
}

const liveClock: Clock = {
  now: () => Date.now(),
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
};

let cached:
  | ((event: unknown) => Promise<{
      statusCode: number;
      headers: Record<string, string>;
      body: string;
    }>)
  | undefined;

function liveRuntime(env: VisibilityEnv): VisibilityRuntime {
  return {
    store: createDynamoStore({ tableName: env.tableName, region: env.region }),
    weather: createOpenMeteoClient(),
    clock: liveClock,
    metrics: createMetrics(env.stage, () => liveClock.now()),
  };
}

/** Public HTTP API: visibility for a 0.1° cell (TD 6). */
export async function handler(event: unknown): Promise<{
  statusCode: number;
  headers: Record<string, string>;
  body: string;
}> {
  if (cached === undefined) {
    const env = readEnv();
    cached = createVisibilityApiHandler({ runtime: liveRuntime(env) });
  }
  return cached(event);
}
