import { z } from 'zod';
import { StageName } from '@kohra/core/contracts';
import { createPorts, type TableNames } from './aws';
import { runBatch, type HazardEnv } from './run';
import type { RawRecord, StageFlags } from './types';

const KinesisEvent = z.object({
  Records: z.array(
    z.object({
      kinesis: z.object({
        data: z.string(),
        partitionKey: z.string(),
      }),
    }),
  ),
});

export interface HandlerEnv extends HazardEnv, TableNames {}

function required(source: NodeJS.ProcessEnv, key: string): string {
  const value = source[key];
  if (value === undefined || value === '') throw new Error(`missing ${key}`);
  return value;
}

/** Lambda environment. The hash salt is the stack id (Q19), never a value from the repo. */
export function readEnv(source: NodeJS.ProcessEnv = process.env): HandlerEnv {
  const stage = StageName.parse(required(source, 'KOHRA_STAGE'));
  const flags: StageFlags = {
    testAreas: required(source, 'KOHRA_TEST_AREAS') === 'true',
    simulation: required(source, 'KOHRA_SIMULATION') === 'true',
  };
  return {
    stage,
    flags,
    hashSalt: required(source, 'KOHRA_HASH_SALT'),
    hazards: required(source, 'KOHRA_HAZARDS_TABLE'),
    devices: required(source, 'KOHRA_DEVICES_TABLE'),
    busName: required(source, 'KOHRA_BUS_NAME'),
    iotEndpoint: source.KOHRA_IOT_ENDPOINT ?? '',
    region: required(source, 'AWS_REGION'),
  };
}

export function kinesisRecords(event: unknown): RawRecord[] {
  const parsed = KinesisEvent.safeParse(event);
  if (!parsed.success) throw new Error('kinesis event failed schema');
  return parsed.data.Records.map((record) => ({
    json: Buffer.from(record.kinesis.data, 'base64').toString('utf8'),
    partitionKey: record.kinesis.partitionKey,
  }));
}

let ports: ReturnType<typeof createPorts> | undefined;

/** Kinesis consumer (TD 10.1). One batch becomes clusters, a retained tile, and domain events. */
export async function handler(event: unknown): Promise<void> {
  const env = readEnv();
  ports ??= createPorts(env);
  await runBatch(kinesisRecords(event), ports, env);
}
