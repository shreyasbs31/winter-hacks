import { ConditionalCheckFailedException, DynamoDBClient } from '@aws-sdk/client-dynamodb';
import {
  DynamoDBDocumentClient,
  GetCommand,
  PutCommand,
  QueryCommand,
  UpdateCommand,
} from '@aws-sdk/lib-dynamodb';
import {
  ClusterId,
  DOMAIN_EVENT_NAMES,
  EpochMs,
  Gh5,
  Heading,
  IncidentId,
  IncidentKind,
  IncidentSos,
  IncidentStatus,
  LatLon,
  type DomainEventName,
} from '@kohra/core/contracts';
import {
  compareIncidentsForConsole,
  type ClusterEndedMarker,
  type IncidentCondition,
  type IncidentQueryResult,
  type IncidentRepository,
  type PutIfAbsentResult,
} from '../domain/incidents';
import { DomainHttpError } from '../domain/problem';
import {
  clusterEndedPk,
  clusterLinkPk,
  computeIncidentTtlSeconds,
  emptyIncidentCounts,
  incidentPk,
  incidentStatusPk,
  type IncidentCountsByStatus,
  type IncidentRecord,
  type IncidentTimelineEntry,
} from '../domain/types';
import { isPointInBBox } from '../domain/validation';

const BY_STATUS_INDEX = 'byStatus';
const BY_CLUSTER_INDEX = 'byCluster';

const DOMAIN_EVENT_SET = new Set<string>(DOMAIN_EVENT_NAMES);

function isDomainEventName(value: unknown): value is DomainEventName {
  return typeof value === 'string' && DOMAIN_EVENT_SET.has(value);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function linkedIds(item: unknown): string[] {
  if (!isRecord(item)) return [];
  const raw = item['ids'];
  if (raw instanceof Set) {
    return [...raw].filter((entry): entry is string => typeof entry === 'string');
  }
  if (Array.isArray(raw)) {
    return raw.filter((entry): entry is string => typeof entry === 'string');
  }
  return [];
}

function parseTimelineEntry(raw: unknown): IncidentTimelineEntry {
  if (!isRecord(raw)) {
    throw new Error('Invalid incident timeline entry');
  }
  const at = EpochMs.parse(raw['at']);
  const status = IncidentStatus.parse(raw['status']);
  const sos = IncidentSos.parse(raw['sos']);
  if (!isDomainEventName(raw['event'])) {
    throw new Error('Invalid timeline event name');
  }
  const reason = raw['reason'];
  if (reason !== undefined && typeof reason !== 'string') {
    throw new Error('Invalid timeline reason');
  }
  return {
    at,
    status,
    sos,
    event: raw['event'],
    ...(reason !== undefined ? { reason } : {}),
  };
}

export function parseIncidentItem(raw: unknown): IncidentRecord {
  if (!isRecord(raw)) {
    throw new Error('Invalid DynamoDB incident item');
  }
  const id = IncidentId.parse(raw['id']);
  const kind = IncidentKind.parse(raw['kind']);
  const status = IncidentStatus.parse(raw['status']);
  const pos = LatLon.parse(raw['pos']);
  const rawRoadName = raw['roadName'];
  if (rawRoadName !== null && typeof rawRoadName !== 'string') {
    throw new Error('Invalid incident roadName');
  }
  const dir = Heading.parse(raw['dir']);
  const clusterId = ClusterId.parse(raw['clusterId']);
  const home = Gh5.parse(raw['home']);
  const members = raw['members'];
  const qlen = raw['qlen'];
  if (typeof members !== 'number' || !Number.isInteger(members) || members < 0) {
    throw new Error('Invalid incident members count');
  }
  if (typeof qlen !== 'number' || !Number.isFinite(qlen) || qlen < 0) {
    throw new Error('Invalid incident qlen');
  }
  const sos = IncidentSos.parse(raw['sos']);
  const rawTimeline = raw['timeline'];
  if (!Array.isArray(rawTimeline)) {
    throw new Error('Invalid incident timeline');
  }
  const timeline = rawTimeline.map(parseTimelineEntry);
  const created = EpochMs.parse(raw['created']);
  const updated = EpochMs.parse(raw['updated']);
  const ttl = raw['ttl'];
  if (typeof ttl !== 'number' || !Number.isInteger(ttl) || ttl < 0) {
    throw new Error('Invalid incident ttl');
  }
  return {
    id,
    kind,
    status,
    pos,
    roadName: rawRoadName,
    dir,
    clusterId,
    home,
    members,
    qlen,
    sos,
    timeline,
    created,
    updated,
    ttl,
    ...(raw['publishPending'] === true ? { publishPending: true } : {}),
  };
}

function toDynamoIncidentItem(record: IncidentRecord): Record<string, unknown> {
  return {
    PK: incidentPk(record.id),
    statusPk: incidentStatusPk(record.status),
    id: record.id,
    kind: record.kind,
    status: record.status,
    pos: record.pos,
    roadName: record.roadName,
    dir: record.dir,
    clusterId: record.clusterId,
    home: record.home,
    members: record.members,
    qlen: record.qlen,
    sos: record.sos,
    timeline: record.timeline.map((entry) => ({
      at: entry.at,
      status: entry.status,
      sos: entry.sos,
      event: entry.event,
      ...(entry.reason !== undefined ? { reason: entry.reason } : {}),
    })),
    created: record.created,
    updated: record.updated,
    ttl: record.ttl,
    ...(record.publishPending ? { publishPending: true } : {}),
  };
}

function isConditionalCheckFailed(err: unknown): boolean {
  if (err instanceof ConditionalCheckFailedException) return true;
  return isRecord(err) && err['name'] === 'ConditionalCheckFailedException';
}

function encodeCursor(offset: number): string {
  return Buffer.from(JSON.stringify({ offset }), 'utf8').toString('base64url');
}

function decodeCursor(cursor: string | undefined): number {
  if (cursor === undefined || cursor.length === 0) return 0;
  try {
    const json = Buffer.from(cursor, 'base64url').toString('utf8');
    const parsed: unknown = JSON.parse(json);
    if (
      isRecord(parsed) &&
      typeof parsed['offset'] === 'number' &&
      Number.isInteger(parsed['offset']) &&
      parsed['offset'] >= 0
    ) {
      return parsed['offset'];
    }
  } catch {
    throw new DomainHttpError({ status: 400, detail: 'Invalid pagination cursor' });
  }
  throw new DomainHttpError({ status: 400, detail: 'Invalid pagination cursor' });
}

export interface DocumentClientLike {
  send(command: unknown): Promise<unknown>;
}

export function createDynamoIncidentRepository(args: {
  readonly tableName: string;
  readonly client?: DocumentClientLike;
}): IncidentRepository {
  const client: DocumentClientLike =
    args.client ?? DynamoDBDocumentClient.from(new DynamoDBClient({}));
  const { tableName } = args;

  const getIncident = async (id: IncidentId): Promise<IncidentRecord | null> => {
    const response = await client.send(
      new GetCommand({
        TableName: tableName,
        Key: { PK: incidentPk(id) },
        ConsistentRead: true,
      }),
    );
    if (!isRecord(response) || !isRecord(response['Item'])) return null;
    return parseIncidentItem(response['Item']);
  };

  const linkClusterIncident = async (record: IncidentRecord): Promise<void> => {
    await client.send(
      new UpdateCommand({
        TableName: tableName,
        Key: { PK: clusterLinkPk(record.clusterId) },
        UpdateExpression: 'ADD ids :id SET #ttl = :ttl',
        ExpressionAttributeNames: { '#ttl': 'ttl' },
        ExpressionAttributeValues: {
          ':id': new Set([record.id]),
          ':ttl': record.ttl,
        },
      }),
    );
  };

  const queryByStatus = async (status: IncidentStatus): Promise<IncidentRecord[]> => {
    const records: IncidentRecord[] = [];
    let exclusiveStartKey: Record<string, unknown> | undefined;
    do {
      const response = await client.send(
        new QueryCommand({
          TableName: tableName,
          IndexName: BY_STATUS_INDEX,
          KeyConditionExpression: 'statusPk = :statusPk',
          ExpressionAttributeValues: {
            ':statusPk': incidentStatusPk(status),
          },
          ScanIndexForward: false,
          ...(exclusiveStartKey ? { ExclusiveStartKey: exclusiveStartKey } : {}),
        }),
      );
      if (isRecord(response) && Array.isArray(response['Items'])) {
        for (const item of response['Items']) {
          records.push(parseIncidentItem(item));
        }
      }
      exclusiveStartKey =
        isRecord(response) && isRecord(response['LastEvaluatedKey'])
          ? response['LastEvaluatedKey']
          : undefined;
    } while (exclusiveStartKey !== undefined);
    return records;
  };

  const countSingleStatus = async (status: IncidentStatus): Promise<number> => {
    let total = 0;
    let exclusiveStartKey: Record<string, unknown> | undefined;
    do {
      const response = await client.send(
        new QueryCommand({
          TableName: tableName,
          IndexName: BY_STATUS_INDEX,
          KeyConditionExpression: 'statusPk = :statusPk',
          ExpressionAttributeValues: {
            ':statusPk': incidentStatusPk(status),
          },
          Select: 'COUNT',
          ...(exclusiveStartKey ? { ExclusiveStartKey: exclusiveStartKey } : {}),
        }),
      );
      if (isRecord(response) && typeof response['Count'] === 'number') {
        total += response['Count'];
      }
      exclusiveStartKey =
        isRecord(response) && isRecord(response['LastEvaluatedKey'])
          ? response['LastEvaluatedKey']
          : undefined;
    } while (exclusiveStartKey !== undefined);
    return total;
  };

  return {
    async createIfAbsent(record): Promise<PutIfAbsentResult> {
      try {
        await client.send(
          new PutCommand({
            TableName: tableName,
            Item: toDynamoIncidentItem(record),
            ConditionExpression: 'attribute_not_exists(PK)',
          }),
        );
        await linkClusterIncident(record);
        return 'created';
      } catch (err) {
        if (isConditionalCheckFailed(err)) {
          await linkClusterIncident(record);
          return 'already_exists';
        }
        throw err;
      }
    },

    async getById(id) {
      const response = await client.send(
        new GetCommand({
          TableName: tableName,
          Key: { PK: incidentPk(id) },
          ConsistentRead: true,
        }),
      );
      if (!isRecord(response) || response['Item'] === undefined) return null;
      return parseIncidentItem(response['Item']);
    },

    async updateConditional(record, expected: IncidentCondition): Promise<boolean> {
      try {
        await client.send(
          new UpdateCommand({
            TableName: tableName,
            Key: { PK: incidentPk(record.id) },
            UpdateExpression:
              'SET #status = :status, statusPk = :statusPk, sos = :sos, members = :members, qlen = :qlen, timeline = :timeline, updated = :updated, #ttl = :ttl, publishPending = :publishPending',
            ConditionExpression:
              'attribute_exists(PK) AND #status = :expectedStatus AND sos = :expectedSos AND updated = :expectedUpdated',
            ExpressionAttributeNames: {
              '#status': 'status',
              '#ttl': 'ttl',
            },
            ExpressionAttributeValues: {
              ':status': record.status,
              ':statusPk': incidentStatusPk(record.status),
              ':sos': record.sos,
              ':members': record.members,
              ':qlen': record.qlen,
              ':timeline': record.timeline.map((entry) => ({
                at: entry.at,
                status: entry.status,
                sos: entry.sos,
                event: entry.event,
                ...(entry.reason !== undefined ? { reason: entry.reason } : {}),
              })),
              ':updated': record.updated,
              ':ttl': record.ttl,
              ':expectedStatus': expected.status,
              ':expectedSos': expected.sos,
              ':expectedUpdated': expected.updated,
              ':publishPending': record.publishPending ?? false,
            },
          }),
        );
        return true;
      } catch (err) {
        if (isConditionalCheckFailed(err)) return false;
        throw err;
      }
    },

    async markPublished(id, version) {
      try {
        await client.send(
          new UpdateCommand({
            TableName: tableName,
            Key: { PK: incidentPk(id) },
            UpdateExpression: 'REMOVE publishPending',
            ConditionExpression:
              '#status = :status AND sos = :sos AND updated = :updated AND publishPending = :pending',
            ExpressionAttributeNames: { '#status': 'status' },
            ExpressionAttributeValues: {
              ':status': version.status,
              ':sos': version.sos,
              ':updated': version.updated,
              ':pending': true,
            },
          }),
        );
      } catch (err) {
        if (!isConditionalCheckFailed(err)) throw err;
      }
    },

    async markClusterEnded(marker: ClusterEndedMarker): Promise<void> {
      await client.send(
        new PutCommand({
          TableName: tableName,
          Item: {
            PK: clusterEndedPk(marker.clusterId),
            home: marker.home,
            at: marker.at,
            reason: marker.reason,
            ttl: computeIncidentTtlSeconds(marker.at),
          },
        }),
      );
    },

    async getClusterEnded(clusterId): Promise<ClusterEndedMarker | null> {
      const response = await client.send(
        new GetCommand({
          TableName: tableName,
          Key: { PK: clusterEndedPk(clusterId) },
          ConsistentRead: true,
        }),
      );
      if (!isRecord(response) || !isRecord(response['Item'])) return null;
      const item = response['Item'];
      const reason = item['reason'];
      if (reason !== 'CLEARED' && reason !== 'EXPIRED') return null;
      return {
        clusterId,
        home: Gh5.parse(item['home']),
        at: EpochMs.parse(item['at']),
        reason,
      };
    },

    async listByCluster(clusterId) {
      const linked = await client.send(
        new GetCommand({
          TableName: tableName,
          Key: { PK: clusterLinkPk(clusterId) },
          ConsistentRead: true,
        }),
      );
      const ids = linkedIds(isRecord(linked) ? linked['Item'] : undefined);
      if (ids.length > 0) {
        const records: IncidentRecord[] = [];
        for (const id of ids) {
          const parsed = IncidentId.safeParse(id);
          if (!parsed.success) continue;
          const found = await getIncident(parsed.data);
          if (found) records.push(found);
        }
        return records;
      }

      const records: IncidentRecord[] = [];
      let exclusiveStartKey: Record<string, unknown> | undefined;
      do {
        const response = await client.send(
          new QueryCommand({
            TableName: tableName,
            IndexName: BY_CLUSTER_INDEX,
            KeyConditionExpression: 'clusterId = :clusterId',
            ExpressionAttributeValues: {
              ':clusterId': clusterId,
            },
            ...(exclusiveStartKey ? { ExclusiveStartKey: exclusiveStartKey } : {}),
          }),
        );
        if (isRecord(response) && Array.isArray(response['Items'])) {
          for (const item of response['Items']) {
            records.push(parseIncidentItem(item));
          }
        }
        exclusiveStartKey =
          isRecord(response) && isRecord(response['LastEvaluatedKey'])
            ? response['LastEvaluatedKey']
            : undefined;
      } while (exclusiveStartKey !== undefined);
      return records;
    },

    async queryIncidents(query): Promise<IncidentQueryResult> {
      const offset = decodeCursor(query.next);
      const statuses = query.status ? [query.status] : IncidentStatus.options;
      const groups = await Promise.all(statuses.map((status) => queryByStatus(status)));
      const filtered = groups
        .flat()
        .filter((record) => !query.bbox || isPointInBBox(record.pos, query.bbox))
        .sort(compareIncidentsForConsole);
      const items = filtered.slice(offset, offset + query.limit);
      const next =
        offset + items.length < filtered.length ? encodeCursor(offset + items.length) : null;
      return { items, next };
    },

    async countByStatus(): Promise<IncidentCountsByStatus> {
      const counts = emptyIncidentCounts();
      const results = await Promise.all(
        IncidentStatus.options.map(async (status) => ({
          status,
          count: await countSingleStatus(status),
        })),
      );
      for (const { status, count } of results) {
        counts[status] = count;
      }
      return counts;
    },
  };
}
