import type { GetMetricDataCommand } from '@aws-sdk/client-cloudwatch';
import { ConditionalCheckFailedException } from '@aws-sdk/client-dynamodb';
import type { PublishCommand } from '@aws-sdk/client-iot-data-plane';
import {
  GetCommand,
  PutCommand,
  QueryCommand,
  ScanCommand,
  UpdateCommand,
} from '@aws-sdk/lib-dynamodb';
import { IncidentChange, topics } from '@kohra/core/contracts';
import { describe, expect, it } from 'vitest';
import { createCloudWatchMetricsReader } from '../src/adapters/cloudwatch-metrics';
import { createDynamoClusterReader } from '../src/adapters/dynamodb-hazards';
import { createDynamoIncidentRepository } from '../src/adapters/dynamodb-incidents';
import { createIotIncidentPublisher } from '../src/adapters/iot-publisher';
import { buildCrashReportedIncident, toIncidentChange } from '../src/domain/incidents';
import { parseBBox } from '../src/domain/validation';

const now = 1_766_030_400_000;

describe('incident AWS adapters', () => {
  it('FR-SOS-06 DynamoDB incident repository enforces attribute_not_exists(PK) and queries byCluster/byStatus', async () => {
    const sent: unknown[] = [];
    let firstPut = true;
    const repo = createDynamoIncidentRepository({
      tableName: 'kohra-incidents-dev',
      client: {
        send(cmd) {
          sent.push(cmd);
          if (cmd instanceof PutCommand) {
            if (firstPut) {
              firstPut = false;
              return Promise.resolve({});
            }
            return Promise.reject(
              new ConditionalCheckFailedException({ message: 'exists', $metadata: {} }),
            );
          }
          if (cmd instanceof UpdateCommand) return Promise.resolve({});
          if (cmd instanceof QueryCommand) {
            if (cmd.input.Select === 'COUNT') return Promise.resolve({ Count: 2 });
            return Promise.resolve({ Items: [] });
          }
          if (cmd instanceof GetCommand) return Promise.resolve({ Item: undefined });
          return Promise.resolve({});
        },
      },
    });

    const record = buildCrashReportedIncident({
      v: 1,
      clusterId: 'C-01JFXA0000CRASH0000000000A',
      home: 'tsyz8',
      at: now,
      hz: '01JFXA0000CRASH0000000000A',
      pos: { lat: 28.07121, lon: 77.03452 },
      roadName: 'Delhi-Mumbai Expressway',
      hdg: 184,
    });

    expect(await repo.createIfAbsent(record)).toBe('created');
    expect(await repo.createIfAbsent(record)).toBe('already_exists');
    expect(sent[0]).toBeInstanceOf(PutCommand);
    expect((sent[0] as PutCommand).input.ConditionExpression).toBe('attribute_not_exists(PK)');
    expect(sent[1]).toBeInstanceOf(UpdateCommand);
    expect((sent[1] as UpdateCommand).input.Key).toEqual({
      PK: 'CLINK#C-01JFXA0000CRASH0000000000A',
    });

    await repo.listByCluster('C-01JFXA0000CRASH0000000000A');
    expect(sent.some((cmd) => cmd instanceof GetCommand)).toBe(true);
    expect(
      sent.some((cmd) => cmd instanceof QueryCommand && cmd.input.IndexName === 'byCluster'),
    ).toBe(true);

    const counts = await repo.countByStatus();
    expect(counts.CONFIRMED).toBe(2);
  });

  it('FR-CON-03 DynamoDB hazards reader queries tiles for small bbox and strips device IDs and warnedBy hashes', async () => {
    const sent: unknown[] = [];
    const sampleItem = {
      PK: 'TILE#tsyz8',
      SK: 'CL#C-01JFXA0000CRASH0000000000A',
      lvl: 'RED_PLUS',
      kind: 'CRASH',
      state: 'ACTIVE',
      road: { way: 1, dir: 1, layer: 0, cls: 'motorway', name: 'NH48' },
      head: { lat: 28.07121, lon: 77.03452, way: 1, dir: 1, layer: 0, s: 100 },
      tail: { lat: 28.07433, lon: 77.03401, way: 1, dir: 1, layer: 0, s: 50 },
      qlen: 50,
      members: { 'did-secret-1': { role: 'BEACON' }, 'did-secret-2': { role: 'QUEUE' } },
      warnedBy: new Set(['hash1', 'hash2', 'hash3']),
      hzs: ['01JFXA0000CRASH0000000000A'],
      since: now,
      updated: now,
      expires: now + 600_000,
    };
    const reader = createDynamoClusterReader({
      tableName: 'kohra-hazards-dev',
      now: () => now,
      client: {
        send(cmd) {
          sent.push(cmd);
          if (
            cmd instanceof QueryCommand &&
            cmd.input.ExpressionAttributeValues?.[':pk'] !== 'TILE#tsyz8'
          ) {
            return Promise.resolve({ Items: [] });
          }
          return Promise.resolve({ Items: [sampleItem] });
        },
      },
    });

    const smallClusters = await reader.listActiveInBbox(parseBBox('77.03,28.07,77.04,28.08'));
    expect(sent.every((c) => c instanceof QueryCommand)).toBe(true);
    expect(smallClusters).toHaveLength(1);
    expect(smallClusters[0]?.members).toBe(2);
    expect(smallClusters[0]?.warned).toBe(3);
    expect(smallClusters[0]?.road).toEqual({ way: 1, dir: 1, layer: 0, cls: 'motorway' });
    expect(JSON.stringify(smallClusters)).not.toContain('did-secret');
    expect(JSON.stringify(smallClusters)).not.toContain('hash1');

    sent.length = 0;
    await reader.listActiveInBbox(parseBBox('76.0,27.0,78.0,29.0'));
    expect(sent.some((c) => c instanceof ScanCommand)).toBe(true);
  });

  it('FR-CON-02 cluster list skips an ACTIVE row whose expires has passed', async () => {
    const expiredItem = {
      PK: 'TILE#tsyz8',
      SK: 'CL#C-01JFXA0000CRASH0000000000A',
      lvl: 'RED_PLUS',
      kind: 'CRASH',
      state: 'ACTIVE',
      road: { way: 1, dir: 1, layer: 0, cls: 'motorway', name: 'NH48' },
      head: { lat: 28.07121, lon: 77.03452, way: 1, dir: 1, layer: 0, s: 100 },
      tail: { lat: 28.07433, lon: 77.03401, way: 1, dir: 1, layer: 0, s: 50 },
      qlen: 50,
      members: 2,
      warned: 0,
      hzs: ['01JFXA0000CRASH0000000000A'],
      since: now - 1_800_000,
      updated: now - 1_800_000,
      expires: now - 1,
    };
    const reader = createDynamoClusterReader({
      tableName: 'kohra-hazards-dev',
      now: () => now,
      client: {
        send() {
          return Promise.resolve({ Items: [expiredItem] });
        },
      },
    });
    await expect(reader.listActiveInBbox(parseBBox('77.03,28.07,77.04,28.08'))).resolves.toEqual(
      [],
    );
  });

  it('FR-SOS-07 IoT publisher emits validated IncidentChange to topics.opsIncidents(stage) at QoS 1', async () => {
    const commands: PublishCommand[] = [];
    const publisher = createIotIncidentPublisher({
      client: {
        send(cmd) {
          commands.push(cmd);
          return Promise.resolve({});
        },
      },
    });

    const record = buildCrashReportedIncident({
      v: 1,
      clusterId: 'C-01JFXA0000CRASH0000000000A',
      home: 'tsyz8',
      at: now,
      hz: '01JFXA0000CRASH0000000000A',
      pos: { lat: 28.07121, lon: 77.03452 },
      roadName: 'Delhi-Mumbai Expressway',
      hdg: 184,
    });
    await publisher.publish('sbx-muhir', toIncidentChange(record));

    expect(commands).toHaveLength(1);
    expect(commands[0]?.input.topic).toBe(topics.opsIncidents('sbx-muhir'));
    expect(commands[0]?.input.qos).toBe(1);
    expect(commands[0]?.input.retain).toBe(false);
    const payloadBytes = commands[0]?.input.payload;
    if (!(payloadBytes instanceof Uint8Array)) {
      throw new Error('Expected Uint8Array payload');
    }
    const decoded: unknown = JSON.parse(new TextDecoder().decode(payloadBytes));
    expect(IncidentChange.parse(decoded).dir).toBe(184);
    expect(typeof decoded === 'object' && decoded !== null && 'home' in decoded).toBe(false);
  });

  it('FR-CON-05 CloudWatch metrics reader queries KOHRA/{stage} and aggregates dimensioned series', async () => {
    let seenCommand: GetMetricDataCommand | undefined;
    const reader = createCloudWatchMetricsReader({
      stage: 'dev',
      client: {
        send(cmd) {
          seenCommand = cmd;
          return Promise.resolve({
            $metadata: {},
            MetricDataResults: [
              { Id: 'latency_p50_red', Values: [300] },
              { Id: 'latency_p50_red_plus', Values: [500] },
              { Id: 'latency_p95_red', Values: [700] },
              { Id: 'latency_p95_red_plus', Values: [1100] },
              { Id: 'acks_red', Values: [10] },
              { Id: 'acks_red_plus', Values: [10] },
              { Id: 'clusters_red', Values: [2] },
              { Id: 'clusters_red_plus', Values: [1] },
            ],
          });
        },
      },
    });

    const metrics = await reader.readMetrics({ label: '15m', seconds: 900 }, now);
    expect(seenCommand?.input.MetricDataQueries?.[0]?.MetricStat?.Metric?.Namespace).toBe(
      'KOHRA/dev',
    );
    expect(metrics).toEqual({
      latencyP50: 400,
      latencyP95: 1100,
      acks: 20,
      clusters: 3,
    });
  });
});
