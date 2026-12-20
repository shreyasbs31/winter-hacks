import { TimeResponse, config, type VisibilityResponse } from '@kohra/core/contracts';
import { z } from 'zod';
import { DomainHttpError, createProblemDetail, type ProblemDetail } from './domain/problem';
import { parseVisibilityQuery } from './domain/query';
import { logInfo } from './metrics';
import { getVisibility, type VisibilityRuntime } from './run';

const HttpEvent = z.object({
  rawPath: z.string().optional(),
  queryStringParameters: z.record(z.string(), z.string().optional()).nullable().optional(),
  requestContext: z.object({
    requestId: z.string().optional(),
    stage: z.string().optional(),
    http: z.object({
      method: z.string(),
      path: z.string(),
    }),
  }),
});

export interface HttpResult {
  readonly statusCode: number;
  readonly headers: Record<string, string>;
  readonly body: string;
}

export interface VisibilityApiDeps {
  readonly runtime: VisibilityRuntime;
  readonly now?: () => number;
}

function jsonResponse(statusCode: number, body: unknown, cacheControl?: string): HttpResult {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (cacheControl !== undefined) headers['cache-control'] = cacheControl;
  return { statusCode, headers, body: JSON.stringify(body) };
}

function problemResponse(problem: ProblemDetail): HttpResult {
  return {
    statusCode: problem.status,
    headers: { 'content-type': 'application/problem+json', 'cache-control': 'no-store' },
    body: JSON.stringify(problem),
  };
}

/** TD 6 caches a real forecast for 15 min. Fallback and stale bodies must not stick at the edge. */
function visibilityCacheControl(source: string): string {
  if (source === 'open-meteo' || source === 'cache') {
    return `max-age=${String(config.vis.cacheCfMin * 60)}`;
  }
  return 'no-store';
}

function normalizePath(rawPath: string, stage: string | undefined, fallback: string): string {
  let path = rawPath || fallback;
  if (stage !== undefined && stage !== '$default' && path.startsWith(`/${stage}/`)) {
    path = path.slice(stage.length + 1);
  }
  if (path.length > 1 && path.endsWith('/')) path = path.slice(0, -1);
  return path;
}

function queryOf(
  raw: Record<string, string | undefined> | null | undefined,
): Record<string, string | undefined> {
  return raw ?? {};
}

export function createVisibilityApiHandler(
  deps: VisibilityApiDeps,
): (event: unknown) => Promise<HttpResult> {
  const now = deps.now ?? (() => deps.runtime.clock.now());

  return async (event: unknown) => {
    const parsed = HttpEvent.safeParse(event);
    if (!parsed.success) {
      return problemResponse(
        createProblemDetail({ status: 400, detail: 'Invalid request', instance: '/' }),
      );
    }
    const method = parsed.data.requestContext.http.method.toUpperCase();
    const path = normalizePath(
      parsed.data.rawPath ?? '',
      parsed.data.requestContext.stage,
      parsed.data.requestContext.http.path,
    );
    const requestId = parsed.data.requestContext.requestId;

    try {
      if (method === 'GET' && path === '/api/v1/visibility') {
        const coords = parseVisibilityQuery(queryOf(parsed.data.queryStringParameters), path);
        const body: VisibilityResponse = await getVisibility(deps.runtime, coords.lat, coords.lon);
        logInfo({
          msg: 'api.ok',
          route: 'GET /api/v1/visibility',
          statusCode: 200,
          ...(requestId !== undefined ? { requestId } : {}),
        });
        return jsonResponse(200, body, visibilityCacheControl(body.source));
      }

      if (method === 'GET' && path === '/api/v1/time') {
        const body = TimeResponse.parse({ now: now() });
        logInfo({
          msg: 'api.ok',
          route: 'GET /api/v1/time',
          statusCode: 200,
          ...(requestId !== undefined ? { requestId } : {}),
        });
        return jsonResponse(200, body, 'no-store');
      }

      throw new DomainHttpError({
        status: 404,
        detail: `Route ${method} ${path} not found`,
        instance: path,
      });
    } catch (err) {
      if (err instanceof DomainHttpError) {
        logInfo({
          msg: 'api.client_error',
          route: `${method} ${path}`,
          statusCode: err.problem.status,
          ...(requestId !== undefined ? { requestId } : {}),
        });
        return problemResponse(err.problem);
      }
      logInfo({
        msg: 'api.error',
        route: `${method} ${path}`,
        statusCode: 500,
        errorName: err instanceof Error ? err.name : 'UnknownError',
        ...(requestId !== undefined ? { requestId } : {}),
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

export function createTimeApiHandler(
  now: () => number = () => Date.now(),
): (event: unknown) => Promise<HttpResult> {
  return (event: unknown) => {
    const parsed = HttpEvent.safeParse(event);
    if (!parsed.success) {
      return Promise.resolve(
        problemResponse(
          createProblemDetail({ status: 400, detail: 'Invalid request', instance: '/' }),
        ),
      );
    }
    const method = parsed.data.requestContext.http.method.toUpperCase();
    const path = normalizePath(
      parsed.data.rawPath ?? '',
      parsed.data.requestContext.stage,
      parsed.data.requestContext.http.path,
    );
    if (method === 'GET' && path === '/api/v1/time') {
      return Promise.resolve(jsonResponse(200, TimeResponse.parse({ now: now() }), 'no-store'));
    }
    return Promise.resolve(
      problemResponse(
        createProblemDetail({
          status: 404,
          detail: `Route ${method} ${path} not found`,
          instance: path,
        }),
      ),
    );
  };
}
