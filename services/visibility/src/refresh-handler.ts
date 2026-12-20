import { z } from 'zod';
import { createDynamoStore } from './adapters/dynamo';
import { createOpenMeteoClient } from './adapters/open-meteo';
import { readEnv } from './handler';
import { createMetrics } from './metrics';
import type { Clock } from './ports';
import { refreshRequested, type VisibilityRuntime } from './run';

const ScheduleEvent = z.object({}).passthrough();

const liveClock: Clock = {
  now: () => Date.now(),
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
};

let runtime: VisibilityRuntime | undefined;

/** EventBridge Scheduler: refresh cells requested in the last hour (TD 4 S5). */
export async function handler(event: unknown): Promise<void> {
  ScheduleEvent.parse(event ?? {});
  if (runtime === undefined) {
    const env = readEnv();
    runtime = {
      store: createDynamoStore({ tableName: env.tableName, region: env.region }),
      weather: createOpenMeteoClient(),
      clock: liveClock,
      metrics: createMetrics(env.stage, () => liveClock.now()),
    };
  }
  await refreshRequested(runtime);
}
