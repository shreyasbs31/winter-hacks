import type {
  ClusterChange,
  ClusterId,
  IncidentChange,
  IncidentId,
  IncidentStatus,
  StageName,
} from '@kohra/core/contracts';
import type { APIGatewayEventRequestContextV2 } from 'aws-lambda';
import type { MetricsReader } from '../src/adapters/cloudwatch-metrics';
import type { ClusterReader } from '../src/adapters/dynamodb-hazards';
import type { ServiceLogger } from '../src/adapters/logger';
import {
  compareIncidentsForConsole,
  type ClusterEndedMarker,
  type IncidentCondition,
  type IncidentPublisher,
  type IncidentQueryResult,
  type IncidentRepository,
  type PutIfAbsentResult,
} from '../src/domain/incidents';
import {
  emptyIncidentCounts,
  type BBox,
  type IncidentCountsByStatus,
  type IncidentRecord,
  type MetricsSnapshot,
} from '../src/domain/types';
import { isPointInBBox } from '../src/domain/validation';
import type { IncidentApiEvent } from '../src/handlers/api';

export class InMemoryIncidentRepository implements IncidentRepository {
  readonly items = new Map<IncidentId, IncidentRecord>();
  readonly ended = new Map<ClusterId, ClusterEndedMarker>();
  createAttempts = 0;
  updateAttempts = 0;

  createIfAbsent(record: IncidentRecord): Promise<PutIfAbsentResult> {
    this.createAttempts += 1;
    if (this.items.has(record.id)) {
      return Promise.resolve('already_exists');
    }
    this.items.set(record.id, structuredClone(record));
    return Promise.resolve('created');
  }

  getById(id: IncidentId): Promise<IncidentRecord | null> {
    const found = this.items.get(id);
    return Promise.resolve(found ? structuredClone(found) : null);
  }

  updateConditional(record: IncidentRecord, expected: IncidentCondition): Promise<boolean> {
    this.updateAttempts += 1;
    const current = this.items.get(record.id);
    if (!current) return Promise.resolve(false);
    if (
      current.status !== expected.status ||
      current.sos !== expected.sos ||
      current.updated !== expected.updated
    ) {
      return Promise.resolve(false);
    }
    this.items.set(record.id, structuredClone(record));
    return Promise.resolve(true);
  }

  markPublished(id: IncidentId, version: IncidentCondition): Promise<void> {
    const current = this.items.get(id);
    if (
      current &&
      current.status === version.status &&
      current.sos === version.sos &&
      current.updated === version.updated
    ) {
      const published = { ...current };
      delete published.publishPending;
      this.items.set(id, published);
    }
    return Promise.resolve();
  }

  markClusterEnded(marker: ClusterEndedMarker): Promise<void> {
    this.ended.set(marker.clusterId, structuredClone(marker));
    return Promise.resolve();
  }

  getClusterEnded(clusterId: ClusterId): Promise<ClusterEndedMarker | null> {
    const found = this.ended.get(clusterId);
    return Promise.resolve(found ? structuredClone(found) : null);
  }

  listByCluster(clusterId: ClusterId): Promise<readonly IncidentRecord[]> {
    return Promise.resolve(
      [...this.items.values()]
        .filter((item) => item.clusterId === clusterId)
        .map((item) => structuredClone(item)),
    );
  }

  queryIncidents(query: {
    readonly status?: IncidentStatus;
    readonly bbox?: BBox;
    readonly limit: number;
    readonly next?: string;
  }): Promise<IncidentQueryResult> {
    const offset = query.next ? Number(query.next) : 0;
    const filtered = [...this.items.values()]
      .filter(
        (item) =>
          (!query.status || item.status === query.status) &&
          (!query.bbox || isPointInBBox(item.pos, query.bbox)),
      )
      .sort(compareIncidentsForConsole)
      .map((item) => structuredClone(item));
    const slice = filtered.slice(offset, offset + query.limit);
    const next = offset + slice.length < filtered.length ? String(offset + slice.length) : null;
    return Promise.resolve({ items: slice, next });
  }

  countByStatus(): Promise<IncidentCountsByStatus> {
    const counts = emptyIncidentCounts();
    for (const item of this.items.values()) {
      counts[item.status] += 1;
    }
    return Promise.resolve(counts);
  }
}

export class RecordingIncidentPublisher implements IncidentPublisher {
  readonly published: { readonly stage: StageName; readonly change: IncidentChange }[] = [];

  publish(stage: StageName, change: IncidentChange): Promise<void> {
    this.published.push({ stage, change: structuredClone(change) });
    return Promise.resolve();
  }
}

export class InMemoryClusterReader implements ClusterReader {
  constructor(private readonly records: readonly ClusterChange[]) {}

  listActiveInBbox(bbox: BBox): Promise<readonly ClusterChange[]> {
    return Promise.resolve(
      this.records.filter(
        (c) => c.state === 'ACTIVE' && (isPointInBBox(c.head, bbox) || isPointInBBox(c.tail, bbox)),
      ),
    );
  }

  readSize(
    _home: ClusterChange['gh5'],
    clusterId: string,
  ): Promise<{ members: number; qlen: number } | null> {
    const found = this.records.find((cluster) => cluster.id === clusterId);
    return Promise.resolve(found ? { members: found.members, qlen: found.qlen } : null);
  }
}

export class FakeMetricsReader implements MetricsReader {
  constructor(
    private readonly snapshot: Omit<MetricsSnapshot, 'window' | 'incidents'> = {
      latencyP50: 420,
      latencyP95: 980,
      acks: 14,
      clusters: 2,
    },
  ) {}

  readMetrics(): Promise<Omit<MetricsSnapshot, 'window' | 'incidents'>> {
    return Promise.resolve(this.snapshot);
  }
}

export function createLogCapture(): { readonly logger: ServiceLogger; readonly lines: string[] } {
  const lines: string[] = [];
  return {
    lines,
    logger: {
      info(fields) {
        lines.push(JSON.stringify({ level: 'info', ...fields }));
      },
      error(fields) {
        lines.push(JSON.stringify({ level: 'error', ...fields }));
      },
    },
  };
}

export function makeApiEvent(args: {
  readonly method?: string;
  readonly path: string;
  readonly query?: Record<string, string>;
  readonly pathParameters?: Record<string, string>;
  readonly claims?: Record<string, string | number | boolean | string[]> | null;
}): IncidentApiEvent {
  const method = args.method ?? 'GET';
  const baseContext: APIGatewayEventRequestContextV2 = {
    accountId: '000000000000',
    apiId: 'api123',
    domainName: 'api.example.com',
    domainPrefix: 'api',
    http: {
      method,
      path: args.path,
      protocol: 'HTTP/1.1',
      sourceIp: '127.0.0.1',
      userAgent: 'vitest',
    },
    requestId: 'req-1',
    routeKey: `${method} ${args.path}`,
    stage: '$default',
    time: '18/Dec/2026:10:00:00 +0000',
    timeEpoch: 1766052000000,
  };

  const base = {
    version: '2.0',
    routeKey: `${method} ${args.path}`,
    rawPath: args.path,
    rawQueryString: '',
    headers: {},
    ...(args.query ? { queryStringParameters: args.query } : {}),
    ...(args.pathParameters ? { pathParameters: args.pathParameters } : {}),
    isBase64Encoded: false,
  };

  if (args.claims === null) {
    return { ...base, requestContext: baseContext };
  }

  return {
    ...base,
    requestContext: {
      ...baseContext,
      authorizer: {
        principalId: null,
        integrationLatency: null,
        jwt: {
          claims: args.claims ?? { sub: 'resp-1', 'cognito:groups': ['responders'] },
          scopes: null,
        },
      },
    },
  };
}
