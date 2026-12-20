import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { EventBridgeClient, PutEventsCommand } from '@aws-sdk/client-eventbridge';
import { IoTDataPlaneClient, PublishCommand } from '@aws-sdk/client-iot-data-plane';
import {
  BatchGetCommand,
  DynamoDBDocumentClient,
  PutCommand,
  QueryCommand,
  type BatchGetCommandOutput,
  type QueryCommandInput,
} from '@aws-sdk/lib-dynamodb';
import type { DomainPutEventsEntry } from '@kohra/core/contracts';
import { ConflictError } from './errors';
import { EXPIRY_INDEX, eachExpiryPage, type ExpiryHit } from './expiry';
import {
  META_SK,
  deviceItem,
  devicePk,
  metaItem,
  readCluster,
  readDevice,
  readMeta,
  tilePk,
  clusterItem,
} from './item';
import type { HazardPorts } from './run';
import type { DeviceState, PlannedPublish, TileMeta, TileStore } from './types';
import { emptyMeta } from './types';

export interface TableNames {
  readonly hazards: string;
  readonly devices: string;
  readonly busName: string;
  readonly iotEndpoint: string;
  readonly region: string;
}

const PAGE = 100;
const PUT_EVENTS_LIMIT = 10;

function isItem(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function itemsOf(value: unknown): Record<string, unknown>[] {
  if (!Array.isArray(value)) return [];
  return value.filter(isItem);
}

function conflict(err: unknown): boolean {
  return isItem(err) && err.name === 'ConditionalCheckFailedException';
}

async function put(
  doc: DynamoDBDocumentClient,
  input: {
    readonly TableName: string;
    readonly Item: Record<string, unknown>;
    readonly ConditionExpression: string;
    readonly ExpressionAttributeValues?: Record<string, unknown>;
  },
): Promise<void> {
  try {
    await doc.send(new PutCommand(input));
  } catch (err) {
    if (conflict(err)) throw new ConflictError();
    throw err;
  }
}

export interface HazardBindings {
  readonly ports: HazardPorts;
  queryExpiry(exp: string): Promise<readonly ExpiryHit[]>;
}

/** Dynamo, EventBridge and IoT clients shared by the Hazard Service and the Sweeper. */
export function createBindings(names: TableNames): HazardBindings {
  const doc = DynamoDBDocumentClient.from(new DynamoDBClient({ region: names.region }), {
    marshallOptions: { removeUndefinedValues: true },
  });
  const events = new EventBridgeClient({ region: names.region });
  const iot =
    names.iotEndpoint === ''
      ? null
      : new IoTDataPlaneClient({
          region: names.region,
          endpoint: `https://${names.iotEndpoint}`,
        });

  const ports: HazardPorts = {
    async loadTile(home: string): Promise<TileStore> {
      const clusters = [];
      let meta = emptyMeta();
      let startKey: QueryCommandInput['ExclusiveStartKey'];
      do {
        const page = await doc.send(
          new QueryCommand({
            TableName: names.hazards,
            KeyConditionExpression: 'PK = :pk',
            ExpressionAttributeValues: { ':pk': tilePk(home) },
            ExclusiveStartKey: startKey,
          }),
        );
        for (const item of itemsOf(page.Items)) {
          if (item.SK === META_SK) meta = readMeta(item);
          else if (typeof item.SK === 'string' && item.SK.startsWith('CL#'))
            clusters.push(readCluster(item));
        }
        startKey = page.LastEvaluatedKey;
      } while (startKey !== undefined);
      return { clusters, meta };
    },

    async loadDevices(dids: readonly string[]): Promise<Readonly<Record<string, DeviceState>>> {
      const found: Record<string, DeviceState> = {};
      for (let i = 0; i < dids.length; i += PAGE) {
        let keys: { PK: string }[] = dids.slice(i, i + PAGE).map((did) => ({ PK: devicePk(did) }));
        for (let guard = 0; keys.length > 0 && guard < 5; guard += 1) {
          const page: BatchGetCommandOutput = await doc.send(
            new BatchGetCommand({ RequestItems: { [names.devices]: { Keys: keys } } }),
          );
          for (const item of itemsOf(page.Responses?.[names.devices])) {
            const pk = item.PK;
            if (typeof pk === 'string' && pk.startsWith('DEV#'))
              found[pk.slice(4)] = readDevice(item);
          }
          const unprocessed = page.UnprocessedKeys?.[names.devices]?.Keys;
          keys = Array.isArray(unprocessed)
            ? unprocessed.flatMap((key) =>
                isItem(key) && typeof key.PK === 'string' ? [{ PK: key.PK }] : [],
              )
            : [];
        }
        if (keys.length > 0) throw new Error('device read incomplete');
      }
      return found;
    },

    async putCluster(home, stored, oldVer): Promise<void> {
      await put(doc, {
        TableName: names.hazards,
        Item: clusterItem(home, stored),
        ConditionExpression: oldVer === 0 ? 'attribute_not_exists(ver)' : 'ver = :old',
        ...(oldVer === 0 ? {} : { ExpressionAttributeValues: { ':old': oldVer } }),
      });
    },

    async putDevice(did, state, ttlEpochS, oldVer): Promise<void> {
      await put(doc, {
        TableName: names.devices,
        Item: deviceItem(did, state, ttlEpochS),
        ConditionExpression: oldVer === 0 ? 'attribute_not_exists(ver)' : 'ver = :old',
        ...(oldVer === 0 ? {} : { ExpressionAttributeValues: { ':old': oldVer } }),
      });
    },

    async putMeta(home, meta: TileMeta, previous: TileMeta): Promise<void> {
      await put(doc, {
        TableName: names.hazards,
        Item: metaItem(home, meta),
        ConditionExpression: previous.stored ? 'seq = :old' : 'attribute_not_exists(seq)',
        ...(previous.stored ? { ExpressionAttributeValues: { ':old': previous.seq } } : {}),
      });
    },

    async publish(message: PlannedPublish): Promise<void> {
      if (iot === null) throw new Error('missing KOHRA_IOT_ENDPOINT');
      await iot.send(
        new PublishCommand({
          topic: message.topic,
          qos: message.qos,
          retain: message.retain,
          payload: Buffer.from(message.payload),
        }),
      );
    },

    async putDomain(entries: readonly DomainPutEventsEntry[]): Promise<void> {
      for (let i = 0; i < entries.length; i += PUT_EVENTS_LIMIT) {
        const result = await events.send(
          new PutEventsCommand({
            Entries: entries.slice(i, i + PUT_EVENTS_LIMIT).map((entry) => ({
              Source: entry.Source,
              DetailType: entry.DetailType,
              Detail: entry.Detail,
              EventBusName: names.busName,
            })),
          }),
        );
        if ((result.FailedEntryCount ?? 0) > 0) throw new Error('domain event rejected');
      }
    },

    sleep(ms: number): Promise<void> {
      return new Promise((resolve) => setTimeout(resolve, ms));
    },

    now(): number {
      return Date.now();
    },
  };

  return {
    ports,
    queryExpiry(exp: string): Promise<readonly ExpiryHit[]> {
      return eachExpiryPage<NonNullable<QueryCommandInput['ExclusiveStartKey']>>(
        async (startKey) => {
          const page = await doc.send(
            new QueryCommand({
              TableName: names.hazards,
              IndexName: EXPIRY_INDEX,
              KeyConditionExpression: 'exp = :exp',
              ExpressionAttributeValues: { ':exp': exp },
              ExclusiveStartKey: startKey,
            }),
          );
          return { items: itemsOf(page.Items), lastKey: page.LastEvaluatedKey };
        },
      );
    },
  };
}

export function createPorts(names: TableNames): HazardPorts {
  return createBindings(names).ports;
}
