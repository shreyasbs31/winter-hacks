import { StageName } from '@kohra/core/contracts';
import type {
  APIGatewayProxyEventV2,
  APIGatewayProxyEventV2WithJWTAuthorizer,
  APIGatewayProxyStructuredResultV2,
  Context,
} from 'aws-lambda';
import { createCloudWatchMetricsReader, type MetricsReader } from '../adapters/cloudwatch-metrics';
import { createDynamoClusterReader, type ClusterReader } from '../adapters/dynamodb-hazards';
import { createDynamoIncidentRepository } from '../adapters/dynamodb-incidents';
import { createServiceLogger, type ServiceLogger } from '../adapters/logger';
import { requireResponderGroup } from '../domain/auth';
import type { IncidentRepository } from '../domain/incidents';
import { createProblemDetail, DomainHttpError, type ProblemDetail } from '../domain/problem';
import { toIncidentDetail, toIncidentSummary } from '../domain/types';
import {
  parseIncidentIdParam,
  parseMetricsWindow,
  parseOptionalBBox,
  parseOptionalIncidentStatus,
  parsePaginationLimit,
  parseRequiredBBox,
} from '../domain/validation';

export type IncidentApiEvent = APIGatewayProxyEventV2 | APIGatewayProxyEventV2WithJWTAuthorizer;

export interface IncidentApiHandlerDeps {
  readonly incidents: IncidentRepository;
  readonly clusters: ClusterReader;
  readonly metrics: MetricsReader;
  readonly logger?: ServiceLogger;
  readonly now?: () => number;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function extractJwtClaims(event: IncidentApiEvent): Record<string, unknown> | undefined {
  if (!('authorizer' in event.requestContext)) return undefined;
  const authorizer: unknown = event.requestContext.authorizer;
  if (!isRecord(authorizer)) return undefined;
  const jwt = authorizer['jwt'];
  if (!isRecord(jwt)) return undefined;
  const claims = jwt['claims'];
  return isRecord(claims) ? claims : undefined;
}

function normalizePath(event: IncidentApiEvent): string {
  const stage = event.requestContext.stage;
  let path = event.rawPath || event.requestContext.http.path;
  if (stage && stage !== '$default' && path.startsWith(`/${stage}/`)) {
    path = path.slice(stage.length + 1);
  }
  if (path.length > 1 && path.endsWith('/')) {
    path = path.slice(0, -1);
  }
  return path;
}

function jsonResponse(statusCode: number, body: unknown): APIGatewayProxyStructuredResultV2 {
  return {
    statusCode,
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  };
}

function problemResponse(problem: ProblemDetail): APIGatewayProxyStructuredResultV2 {
  return {
    statusCode: problem.status,
    headers: { 'content-type': 'application/problem+json' },
    body: JSON.stringify(problem),
  };
}

function extractIncidentId(event: IncidentApiEvent, path: string): string | undefined {
  const fromParam = event.pathParameters?.['id'];
  const raw =
    fromParam ??
    (path.startsWith('/api/v1/incidents/') ? path.slice('/api/v1/incidents/'.length) : undefined);
  if (raw === undefined || raw.includes('/')) return undefined;
  try {
    return decodeURIComponent(raw);
  } catch {
    throw new DomainHttpError({
      status: 400,
      detail: 'Malformed incident id encoding',
      instance: path,
    });
  }
}

export function createIncidentApiHandler(
  deps: IncidentApiHandlerDeps,
): (
  event: IncidentApiEvent,
  context?: Pick<Context, 'awsRequestId'>,
) => Promise<APIGatewayProxyStructuredResultV2> {
  const logger = deps.logger ?? createServiceLogger();
  const now = deps.now ?? (() => Date.now());

  return async (event, context) => {
    const method = event.requestContext.http.method.toUpperCase();
    const path = normalizePath(event);
    const requestId = context?.awsRequestId ?? event.requestContext.requestId;
    const query = event.queryStringParameters ?? {};

    try {
      requireResponderGroup(extractJwtClaims(event), path);

      if (method === 'GET' && path === '/api/v1/clusters') {
        const bbox = parseRequiredBBox(query['bbox'], path);
        const clusters = await deps.clusters.listActiveInBbox(bbox);
        logger.info({ msg: 'api.ok', route: 'GET /api/v1/clusters', statusCode: 200, requestId });
        return jsonResponse(200, { clusters });
      }

      if (method === 'GET' && path === '/api/v1/incidents') {
        const status = parseOptionalIncidentStatus(query['status'], path);
        const bbox = parseOptionalBBox(query['bbox'], path);
        const limit = parsePaginationLimit(query['limit'], path);
        const nextCursor = query['next'];
        const result = await deps.incidents.queryIncidents({
          ...(status !== undefined ? { status } : {}),
          ...(bbox !== undefined ? { bbox } : {}),
          limit,
          ...(nextCursor !== undefined ? { next: nextCursor } : {}),
        });
        logger.info({ msg: 'api.ok', route: 'GET /api/v1/incidents', statusCode: 200, requestId });
        return jsonResponse(200, {
          incidents: result.items.map(toIncidentSummary),
          next: result.next,
        });
      }

      if (method === 'GET' && path.startsWith('/api/v1/incidents/')) {
        const rawId = extractIncidentId(event, path);
        if (rawId === undefined) {
          throw new DomainHttpError({ status: 404, detail: 'Route not found', instance: path });
        }
        const id = parseIncidentIdParam(rawId, path);
        const incident = await deps.incidents.getById(id);
        if (!incident) {
          throw new DomainHttpError({
            status: 404,
            detail: `Incident ${id} not found`,
            instance: path,
          });
        }
        logger.info({
          msg: 'api.ok',
          route: 'GET /api/v1/incidents/{id}',
          statusCode: 200,
          incidentId: id,
          requestId,
        });
        return jsonResponse(200, toIncidentDetail(incident));
      }

      if (method === 'GET' && path === '/api/v1/metrics') {
        const window = parseMetricsWindow(query['window'], path);
        const [cwMetrics, incidents] = await Promise.all([
          deps.metrics.readMetrics(window, now()),
          deps.incidents.countByStatus(),
        ]);
        logger.info({ msg: 'api.ok', route: 'GET /api/v1/metrics', statusCode: 200, requestId });
        return jsonResponse(200, {
          window: window.label,
          ...cwMetrics,
          incidents,
        });
      }

      throw new DomainHttpError({
        status: 404,
        detail: `Route ${method} ${path} not found`,
        instance: path,
      });
    } catch (err) {
      if (err instanceof DomainHttpError) {
        logger.info({
          msg: 'api.client_error',
          route: `${method} ${path}`,
          statusCode: err.problem.status,
          requestId,
        });
        return problemResponse(err.problem);
      }
      logger.error({
        msg: 'api.error',
        route: `${method} ${path}`,
        statusCode: 500,
        errorName: err instanceof Error ? err.name : 'UnknownError',
        requestId,
      });
      return problemResponse(
        createProblemDetail({
          status: 500,
          detail: 'Internal server error',
          instance: path,
        }),
      );
    }
  };
}

let cachedHandler:
  | ((
      event: IncidentApiEvent,
      context?: Pick<Context, 'awsRequestId'>,
    ) => Promise<APIGatewayProxyStructuredResultV2>)
  | undefined;

export async function handler(
  event: IncidentApiEvent,
  context?: Pick<Context, 'awsRequestId'>,
): Promise<APIGatewayProxyStructuredResultV2> {
  if (!cachedHandler) {
    const stage = StageName.parse(process.env['STAGE'] ?? 'dev');
    const incidentsTable = process.env['INCIDENTS_TABLE'] ?? `kohra-incidents-${stage}`;
    const hazardsTable = process.env['HAZARDS_TABLE'] ?? `kohra-hazards-${stage}`;
    cachedHandler = createIncidentApiHandler({
      incidents: createDynamoIncidentRepository({ tableName: incidentsTable }),
      clusters: createDynamoClusterReader({ tableName: hazardsTable }),
      metrics: createCloudWatchMetricsReader({ stage }),
    });
  }
  return cachedHandler(event, context);
}
