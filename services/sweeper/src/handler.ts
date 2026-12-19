import { StageName } from '@kohra/core/contracts';
import type { TableNames } from '@kohra/hazard/aws';
import { createSweeperPorts } from './aws';
import type { SweeperPorts } from './ports';
import { runSweep } from './run';

export interface SweeperEnv extends TableNames {
  readonly stage: string;
}

function required(source: NodeJS.ProcessEnv, key: string): string {
  const value = source[key];
  if (value === undefined || value === '') throw new Error(`missing ${key}`);
  return value;
}

/** Lambda environment. No hash salt: this function does not hash device ids. */
export function readEnv(source: NodeJS.ProcessEnv = process.env): SweeperEnv {
  return {
    stage: StageName.parse(required(source, 'KOHRA_STAGE')),
    hazards: required(source, 'KOHRA_HAZARDS_TABLE'),
    devices: required(source, 'KOHRA_DEVICES_TABLE'),
    busName: required(source, 'KOHRA_BUS_NAME'),
    iotEndpoint: source.KOHRA_IOT_ENDPOINT ?? '',
    region: required(source, 'AWS_REGION'),
  };
}

let ports: SweeperPorts | undefined;

/**
 * EventBridge Scheduler entry (TD 10.7). The event is a timer, not a product message, so it is
 * not parsed. One invocation is four passes over the current and previous expiry minute.
 */
export async function handler(): Promise<void> {
  const env = readEnv();
  ports ??= createSweeperPorts(env);
  await runSweep(ports, { stage: env.stage });
}
