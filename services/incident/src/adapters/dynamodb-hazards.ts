import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import {
  DynamoDBDocumentClient,
  GetCommand,
  QueryCommand,
  ScanCommand,
} from '@aws-sdk/lib-dynamodb';
import { ClusterChange, Gh5, Hz } from '@kohra/core/contracts';
import { tilesForBBox } from '../domain/geohash';
import type { ClusterSize } from '../domain/incidents';
import type { BBox } from '../domain/types';
import { isPointInBBox } from '../domain/validation';
import type { DocumentClientLike } from './dynamodb-incidents';

export interface ClusterReader {
  listActiveInBbox(bbox: BBox): Promise<readonly ClusterChange[]>;
  readSize(home: Gh5, clusterId: string): Promise<ClusterSize | null>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function countMembers(raw: unknown): number {
  if (typeof raw === 'number' && Number.isInteger(raw) && raw >= 0) return raw;
  if (isRecord(raw)) return Object.keys(raw).length;
  return 0;
}

function countWarned(item: Record<string, unknown>): number {
  const warned = item['warned'];
  if (typeof warned === 'number' && Number.isInteger(warned) && warned >= 0) return warned;
  const warnedBy = item['warnedBy'];
  if (warnedBy instanceof Set) return warnedBy.size;
  if (Array.isArray(warnedBy)) return warnedBy.length;
  return 0;
}

function extractHzs(raw: unknown): string[] {
  const list = raw instanceof Set ? [...raw] : Array.isArray(raw) ? raw : [];
  return list.filter((entry): entry is string => Hz.safeParse(entry).success);
}

export function parseClusterChangeFromHazardItem(raw: unknown): ClusterChange | null {
  if (!isRecord(raw)) return null;
  const pk = raw['PK'];
  const sk = raw['SK'];
  const rawGh5 =
    raw['gh5'] !== undefined
      ? raw['gh5']
      : typeof pk === 'string' && pk.startsWith('TILE#')
        ? pk.slice(5)
        : undefined;
  const gh5Parsed = Gh5.safeParse(rawGh5);
  if (!gh5Parsed.success) return null;

  const rawId =
    raw['id'] !== undefined
      ? raw['id']
      : typeof sk === 'string' && sk.startsWith('CL#')
        ? sk.slice(3)
        : undefined;

  const rawRoad = raw['road'];
  const road = isRecord(rawRoad)
    ? {
        way: rawRoad['way'],
        dir: rawRoad['dir'],
        layer: rawRoad['layer'],
        cls: rawRoad['cls'],
      }
    : rawRoad;

  const parsed = ClusterChange.safeParse({
    id: rawId,
    lvl: raw['lvl'],
    kind: raw['kind'],
    state: raw['state'],
    road,
    head: raw['head'],
    tail: raw['tail'],
    qlen: raw['qlen'],
    members: countMembers(raw['members']),
    warned: countWarned(raw),
    hzs: extractHzs(raw['hzs']),
    since: raw['since'],
    updated: raw['updated'],
    expires: raw['expires'],
    gh5: gh5Parsed.data,
  });
  return parsed.success ? parsed.data : null;
}

export function createDynamoClusterReader(args: {
  readonly tableName: string;
  readonly client?: DocumentClientLike;
  readonly now?: () => number;
}): ClusterReader {
  const client: DocumentClientLike =
    args.client ?? DynamoDBDocumentClient.from(new DynamoDBClient({}));
  const { tableName } = args;
  const now = args.now ?? Date.now;

  const byId = new Map<string, ClusterChange>();

  const collectActiveItems = (items: unknown, bbox: BBox): void => {
    if (!Array.isArray(items)) return;
    const at = now();
    for (const item of items) {
      const cluster = parseClusterChangeFromHazardItem(item);
      if (!cluster || cluster.state !== 'ACTIVE' || cluster.expires < at) continue;
      if (isPointInBBox(cluster.head, bbox) || isPointInBBox(cluster.tail, bbox)) {
        byId.set(cluster.id, cluster);
      }
    }
  };

  const queryTile = async (gh5: Gh5, bbox: BBox): Promise<void> => {
    let exclusiveStartKey: Record<string, unknown> | undefined;
    do {
      const response = await client.send(
        new QueryCommand({
          TableName: tableName,
          KeyConditionExpression: 'PK = :pk AND begins_with(SK, :clPrefix)',
          FilterExpression: '#state = :active',
          ExpressionAttributeNames: { '#state': 'state' },
          ExpressionAttributeValues: {
            ':pk': `TILE#${gh5}`,
            ':clPrefix': 'CL#',
            ':active': 'ACTIVE',
          },
          ...(exclusiveStartKey ? { ExclusiveStartKey: exclusiveStartKey } : {}),
        }),
      );
      if (isRecord(response)) {
        collectActiveItems(response['Items'], bbox);
      }
      exclusiveStartKey =
        isRecord(response) && isRecord(response['LastEvaluatedKey'])
          ? response['LastEvaluatedKey']
          : undefined;
    } while (exclusiveStartKey !== undefined);
  };

  const scanActive = async (bbox: BBox): Promise<void> => {
    let exclusiveStartKey: Record<string, unknown> | undefined;
    do {
      const response = await client.send(
        new ScanCommand({
          TableName: tableName,
          FilterExpression: 'begins_with(SK, :clPrefix) AND #state = :active',
          ExpressionAttributeNames: { '#state': 'state' },
          ExpressionAttributeValues: {
            ':clPrefix': 'CL#',
            ':active': 'ACTIVE',
          },
          ...(exclusiveStartKey ? { ExclusiveStartKey: exclusiveStartKey } : {}),
        }),
      );
      if (isRecord(response)) {
        collectActiveItems(response['Items'], bbox);
      }
      exclusiveStartKey =
        isRecord(response) && isRecord(response['LastEvaluatedKey'])
          ? response['LastEvaluatedKey']
          : undefined;
    } while (exclusiveStartKey !== undefined);
  };

  return {
    async listActiveInBbox(bbox): Promise<readonly ClusterChange[]> {
      byId.clear();
      const tiles = tilesForBBox(bbox);
      if (tiles !== null) {
        await Promise.all(tiles.map((gh5) => queryTile(gh5, bbox)));
      } else {
        await scanActive(bbox);
      }
      return [...byId.values()].sort((a, b) => b.updated - a.updated);
    },

    async readSize(home, clusterId): Promise<ClusterSize | null> {
      const response = await client.send(
        new GetCommand({
          TableName: tableName,
          Key: { PK: `TILE#${home}`, SK: `CL#${clusterId}` },
          ConsistentRead: true,
        }),
      );
      if (!isRecord(response) || !isRecord(response['Item'])) return null;
      const item = response['Item'];
      const qlen = item['qlen'];
      if (typeof qlen !== 'number' || !Number.isFinite(qlen) || qlen < 0) return null;
      return { members: countMembers(item['members']), qlen };
    },
  };
}
