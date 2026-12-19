import { request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { DRIVABLE_HIGHWAY_REGEX } from './osm-tags';
import {
  AreaBboxSchema,
  OverpassResponseSchema,
  type AreaBbox,
  type OverpassResponse,
} from './schemas';

export const DEFAULT_OVERPASS_ENDPOINT = 'https://overpass-api.de/api/interpreter';

const RETRYABLE_HTTP_STATUSES = new Set([429, 502, 503, 504]);

export interface HttpResponse {
  readonly status: number;
  readonly body: string;
}

export type HttpPostFn = (
  url: string,
  body: string,
  headers: Readonly<Record<string, string>>,
  timeoutMs: number,
) => Promise<HttpResponse>;

export interface FetchOverpassOptions {
  readonly endpoint?: string;
  readonly timeoutMs?: number;
  readonly maxRetries?: number;
  readonly baseDelayMs?: number;
  readonly postImpl?: HttpPostFn;
  readonly sleepImpl?: (ms: number) => Promise<void>;
}

/** Builds a single Overpass QL query covering drivable ways and expected-stop features in `bbox`. */
export function buildOverpassQuery(bbox: AreaBbox): string {
  const valid = AreaBboxSchema.parse(bbox);
  const box = `${valid.minLat},${valid.minLon},${valid.maxLat},${valid.maxLon}`;
  return [
    '[out:json][timeout:60];',
    '(',
    `  way["highway"~"${DRIVABLE_HIGHWAY_REGEX}"](${box});`,
    `  node["highway"~"^(traffic_signals|stop|give_way|bus_stop|mini_roundabout)$"](${box});`,
    `  node["barrier"="toll_booth"](${box});`,
    `  node["railway"~"^(level_crossing|crossing)$"](${box});`,
    `  way["barrier"="toll_booth"](${box});`,
    `  nw["amenity"~"^(fuel|parking|bus_station)$"](${box});`,
    ');',
    '(._;>;);',
    'out body;',
  ].join('\n');
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

function defaultHttpPost(
  rawUrl: string,
  body: string,
  headers: Readonly<Record<string, string>>,
  timeoutMs: number,
): Promise<HttpResponse> {
  return new Promise((resolve, reject) => {
    const url = new URL(rawUrl);
    const transport = url.protocol === 'http:' ? httpRequest : httpsRequest;
    const req = transport(
      url,
      {
        method: 'POST',
        headers: {
          ...headers,
          'Content-Length': String(Buffer.byteLength(body, 'utf8')),
        },
        timeout: timeoutMs,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => {
          chunks.push(chunk);
        });
        res.on('end', () => {
          resolve({
            status: res.statusCode ?? 0,
            body: Buffer.concat(chunks).toString('utf8'),
          });
        });
        res.on('error', reject);
      },
    );
    req.on('timeout', () => {
      req.destroy(new Error(`Overpass request timed out after ${timeoutMs} ms`));
    });
    req.on('error', reject);
    req.write(body);
    req.end();
  });
}

/** Fetches and validates one Overpass response for `areaId` with exponential-backoff retries. */
export async function fetchOverpassArea(
  areaId: string,
  bbox: AreaBbox,
  options: FetchOverpassOptions = {},
): Promise<OverpassResponse> {
  const endpoint = options.endpoint ?? DEFAULT_OVERPASS_ENDPOINT;
  const timeoutMs = options.timeoutMs ?? 60_000;
  const maxRetries = options.maxRetries ?? 3;
  const baseDelayMs = options.baseDelayMs ?? 1_500;
  const postImpl = options.postImpl ?? defaultHttpPost;
  const sleepImpl = options.sleepImpl ?? defaultSleep;
  const query = buildOverpassQuery(bbox);

  let lastError: Error = new Error(`Overpass request failed for area "${areaId}"`);

  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    if (attempt > 0) {
      await sleepImpl(baseDelayMs * 2 ** (attempt - 1));
    }

    try {
      const response = await postImpl(
        endpoint,
        `data=${encodeURIComponent(query)}`,
        {
          'Content-Type': 'application/x-www-form-urlencoded',
          Accept: 'application/json',
          'User-Agent': 'kohra-tiles-builder/1.0',
        },
        timeoutMs,
      );

      if (response.status < 200 || response.status >= 300) {
        const err = new Error(
          `Overpass HTTP ${response.status} for area "${areaId}": ${response.body.slice(0, 200)}`,
        );
        if (RETRYABLE_HTTP_STATUSES.has(response.status) && attempt < maxRetries) {
          lastError = err;
          continue;
        }
        throw err;
      }

      let rawJson: unknown;
      try {
        rawJson = JSON.parse(response.body);
      } catch {
        throw new Error(
          `Overpass returned non-JSON for area "${areaId}": ${response.body.slice(0, 200)}`,
        );
      }

      const parsed = OverpassResponseSchema.parse(rawJson);
      if (parsed.remark && parsed.elements.length === 0) {
        throw new Error(`Overpass remark for area "${areaId}": ${parsed.remark}`);
      }
      return parsed;
    } catch (err: unknown) {
      const errorObj = err instanceof Error ? err : new Error(String(err));
      lastError = errorObj;
      const isSchemaOrParseError =
        errorObj.message.includes('non-JSON') ||
        errorObj.message.includes('Overpass remark') ||
        errorObj.name === 'ZodError';
      if (isSchemaOrParseError || attempt >= maxRetries) {
        throw errorObj;
      }
    }
  }

  throw lastError;
}
