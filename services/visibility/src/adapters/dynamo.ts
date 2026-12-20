import { ConditionalCheckFailedException, DynamoDBClient } from '@aws-sdk/client-dynamodb';
import {
  DynamoDBDocumentClient,
  GetCommand,
  PutCommand,
  ScanCommand,
  UpdateCommand,
} from '@aws-sdk/lib-dynamodb';
import { config } from '@kohra/core/contracts';
import type { GridCell } from '../domain/cell';
import { cacheTtlEpochS, parseCachedCell, type CachedCell } from '../domain/item';
import { visibilityLevel } from '../domain/bands';
import type { VisibilityStore } from '../ports';

function isConflict(err: unknown): boolean {
  return err instanceof ConditionalCheckFailedException;
}

function stubItem(cell: GridCell, nowMs: number, untilMs: number): CachedCell {
  const vis = config.vis.defaultM;
  return {
    PK: cell.pk,
    cell: cell.id,
    now: { vis, level: visibilityLevel(vis), at: nowMs },
    outlook: [],
    fetchedAt: 0,
    lastRequested: nowMs,
    ttl: cacheTtlEpochS(nowMs),
    lockUntil: untilMs,
  };
}

export function createDynamoStore(args: {
  readonly tableName: string;
  readonly region: string;
}): VisibilityStore {
  const doc = DynamoDBDocumentClient.from(new DynamoDBClient({ region: args.region }), {
    marshallOptions: { removeUndefinedValues: true },
  });

  return {
    async get(pk: string): Promise<CachedCell | undefined> {
      const page = await doc.send(new GetCommand({ TableName: args.tableName, Key: { PK: pk } }));
      return parseCachedCell(page.Item);
    },

    async put(item: CachedCell): Promise<void> {
      await doc.send(new PutCommand({ TableName: args.tableName, Item: item }));
    },

    async touchRequested(pk: string, at: number): Promise<void> {
      try {
        await doc.send(
          new UpdateCommand({
            TableName: args.tableName,
            Key: { PK: pk },
            UpdateExpression: 'SET lastRequested = :at',
            ConditionExpression: 'attribute_exists(PK)',
            ExpressionAttributeValues: { ':at': at },
          }),
        );
      } catch (err) {
        if (isConflict(err)) return;
        throw err;
      }
    },

    async tryLock(cell: GridCell, nowMs: number, untilMs: number): Promise<boolean> {
      try {
        await doc.send(
          new UpdateCommand({
            TableName: args.tableName,
            Key: { PK: cell.pk },
            UpdateExpression:
              'SET lockUntil = :until, lastRequested = :now, cell = if_not_exists(cell, :cell), #now = if_not_exists(#now, :stubNow), outlook = if_not_exists(outlook, :empty), fetchedAt = if_not_exists(fetchedAt, :zero), #ttl = if_not_exists(#ttl, :ttl)',
            ConditionExpression: 'attribute_not_exists(lockUntil) OR lockUntil < :now',
            ExpressionAttributeNames: { '#now': 'now', '#ttl': 'ttl' },
            ExpressionAttributeValues: {
              ':until': untilMs,
              ':now': nowMs,
              ':cell': cell.id,
              ':stubNow': stubItem(cell, nowMs, untilMs).now,
              ':empty': [],
              ':zero': 0,
              ':ttl': cacheTtlEpochS(nowMs),
            },
          }),
        );
        return true;
      } catch (err) {
        if (isConflict(err)) return false;
        throw err;
      }
    },

    async unlock(pk: string): Promise<void> {
      try {
        await doc.send(
          new UpdateCommand({
            TableName: args.tableName,
            Key: { PK: pk },
            UpdateExpression: 'REMOVE lockUntil',
            ConditionExpression: 'attribute_exists(PK)',
          }),
        );
      } catch (err) {
        if (isConflict(err)) return;
        throw err;
      }
    },

    async listRequestedSince(sinceMs: number): Promise<readonly CachedCell[]> {
      const found: CachedCell[] = [];
      let startKey: Record<string, unknown> | undefined;
      do {
        const page = await doc.send(
          new ScanCommand({
            TableName: args.tableName,
            FilterExpression: 'lastRequested >= :since AND fetchedAt > :zero',
            ExpressionAttributeValues: { ':since': sinceMs, ':zero': 0 },
            ExclusiveStartKey: startKey,
          }),
        );
        for (const raw of page.Items ?? []) {
          const item = parseCachedCell(raw);
          if (item !== undefined) found.push(item);
        }
        startKey = page.LastEvaluatedKey;
      } while (startKey !== undefined);
      return found;
    },
  };
}
