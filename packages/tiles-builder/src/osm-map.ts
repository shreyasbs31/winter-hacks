import { request as httpsRequest } from 'node:https';
import {
  AreaBboxSchema,
  OverpassResponseSchema,
  type AreaBbox,
  type OverpassNode,
  type OverpassRelation,
  type OverpassResponse,
  type OverpassWay,
} from './schemas';

export const DEFAULT_OSM_MAP_ENDPOINT = 'https://api.openstreetmap.org/api/0.6/map';

export interface FetchOsmMapOptions {
  readonly timeoutMs?: number;
  readonly getImpl?: (url: string, timeoutMs: number) => Promise<string>;
  readonly sleepImpl?: (ms: number) => Promise<void>;
  /** Cap on a 429 Retry-After wait. On-demand compile must stay inside the Lambda budget. */
  readonly maxRetryWaitS?: number;
}

function unescapeXml(value: string): string {
  return value
    .replaceAll('&quot;', '"')
    .replaceAll('&apos;', "'")
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&amp;', '&');
}

function parseAttrs(raw: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const re = /([A-Za-z_:][\w:.-]*)\s*=\s*"([^"]*)"/g;
  let match = re.exec(raw);
  while (match) {
    const key = match[1];
    const value = match[2];
    if (key !== undefined && value !== undefined) attrs[key] = unescapeXml(value);
    match = re.exec(raw);
  }
  return attrs;
}

function parseTags(body: string): Record<string, string> | undefined {
  const tags: Record<string, string> = {};
  const re = /<tag\b([^>]*)\/?>/g;
  let match = re.exec(body);
  while (match) {
    const attrs = parseAttrs(match[1] ?? '');
    const key = attrs['k'];
    const value = attrs['v'];
    if (key !== undefined && value !== undefined) tags[key] = value;
    match = re.exec(body);
  }
  return Object.keys(tags).length > 0 ? tags : undefined;
}

function parseNdRefs(body: string): number[] {
  const nodes: number[] = [];
  const re = /<nd\b([^>]*)\/?>/g;
  let match = re.exec(body);
  while (match) {
    const ref = Number(parseAttrs(match[1] ?? '')['ref']);
    if (Number.isInteger(ref)) nodes.push(ref);
    match = re.exec(body);
  }
  return nodes;
}

function parseMembers(body: string): OverpassRelation['members'] {
  const members: OverpassRelation['members'] = [];
  const re = /<member\b([^>]*)\/?>/g;
  let match = re.exec(body);
  while (match) {
    const attrs = parseAttrs(match[1] ?? '');
    const type = attrs['type'];
    const ref = Number(attrs['ref']);
    const role = attrs['role'] ?? '';
    if ((type === 'node' || type === 'way' || type === 'relation') && Number.isInteger(ref)) {
      members.push({ type, ref, role });
    }
    match = re.exec(body);
  }
  return members;
}

/** Turns an OSM map API XML document into the Overpass JSON shape the compiler already reads. */
export function parseOsmMapXml(xml: string): OverpassResponse {
  const elements: OverpassResponse['elements'] = [];
  const re = /<(node|way|relation)\b([^>]*)\/>|<(node|way|relation)\b([^>]*)>([\s\S]*?)<\/\3>/g;
  let match = re.exec(xml);
  while (match) {
    const rawType = match[1] ?? match[3];
    const type =
      rawType === 'node' || rawType === 'way' || rawType === 'relation' ? rawType : undefined;
    const attrRaw = match[2] ?? match[4] ?? '';
    const body = match[5] ?? '';
    const attrs = parseAttrs(attrRaw);
    const id = Number(attrs['id']);
    if (!type || !Number.isInteger(id)) {
      match = re.exec(xml);
      continue;
    }
    if (type === 'node') {
      const lat = Number(attrs['lat']);
      const lon = Number(attrs['lon']);
      if (Number.isFinite(lat) && Number.isFinite(lon)) {
        const node: OverpassNode = { type: 'node', id, lat, lon };
        const tags = parseTags(body);
        elements.push(tags ? { ...node, tags } : node);
      }
    } else if (type === 'way') {
      const way: OverpassWay = { type: 'way', id, nodes: parseNdRefs(body) };
      const tags = parseTags(body);
      elements.push(tags ? { ...way, tags } : way);
    } else {
      const relation: OverpassRelation = {
        type: 'relation',
        id,
        members: parseMembers(body),
      };
      const tags = parseTags(body);
      elements.push(tags ? { ...relation, tags } : relation);
    }
    match = re.exec(xml);
  }
  return OverpassResponseSchema.parse({ elements });
}

function defaultGet(url: string, timeoutMs: number): Promise<string> {
  return new Promise((resolve, reject) => {
    const req = httpsRequest(
      url,
      {
        method: 'GET',
        headers: {
          Accept: 'application/xml, text/xml',
          'User-Agent': 'kohra-tiles-builder/1.0',
        },
        timeout: timeoutMs,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => {
          chunks.push(chunk);
        });
        res.on('end', () => {
          const body = Buffer.concat(chunks).toString('utf8');
          const status = res.statusCode ?? 0;
          if (status < 200 || status >= 300) {
            const retryAfter = res.headers['retry-after'];
            const retryHint =
              typeof retryAfter === 'string' && retryAfter.length > 0
                ? ` retry-after ${retryAfter}`
                : '';
            reject(new Error(`OSM map HTTP ${status}: ${body.slice(0, 200)}${retryHint}`));
            return;
          }
          resolve(body);
        });
        res.on('error', reject);
      },
    );
    req.on('timeout', () => {
      req.destroy(new Error(`OSM map request timed out after ${timeoutMs} ms`));
    });
    req.on('error', reject);
    req.end();
  });
}

function mergeOsmResponses(parts: readonly OverpassResponse[]): OverpassResponse {
  const seen = new Set<string>();
  const elements: OverpassResponse['elements'] = [];
  for (const part of parts) {
    for (const element of part.elements) {
      const key = `${element.type}:${element.id}`;
      if (seen.has(key)) continue;
      seen.add(key);
      elements.push(element);
    }
  }
  return { elements };
}

function splitBbox(bbox: AreaBbox): AreaBbox[] {
  const midLat = (bbox.minLat + bbox.maxLat) / 2;
  const midLon = (bbox.minLon + bbox.maxLon) / 2;
  return [
    { name: bbox.name, minLat: bbox.minLat, maxLat: midLat, minLon: bbox.minLon, maxLon: midLon },
    { name: bbox.name, minLat: bbox.minLat, maxLat: midLat, minLon: midLon, maxLon: bbox.maxLon },
    { name: bbox.name, minLat: midLat, maxLat: bbox.maxLat, minLon: bbox.minLon, maxLon: midLon },
    { name: bbox.name, minLat: midLat, maxLat: bbox.maxLat, minLon: midLon, maxLon: bbox.maxLon },
  ];
}

function tooManyNodes(err: unknown): boolean {
  const message = err instanceof Error ? err.message : String(err);
  return message.includes('too many nodes') || message.includes('HTTP 400');
}

function retryAfterSeconds(err: unknown): number | null {
  const message = err instanceof Error ? err.message : String(err);
  if (!message.includes('HTTP 429')) return null;
  const header = /retry-after (\d+)/i.exec(message);
  if (header?.[1]) return Number(header[1]);
  const body = /try again in (\d+) seconds/i.exec(message);
  if (body?.[1]) return Number(body[1]);
  return 8;
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

/** Fetches every OSM node, way and relation in `bbox` from the OSM map API. */
export async function fetchOsmMapArea(
  bbox: AreaBbox,
  options: FetchOsmMapOptions = {},
): Promise<OverpassResponse> {
  const valid = AreaBboxSchema.parse(bbox);
  const timeoutMs = options.timeoutMs ?? 15_000;
  const getImpl = options.getImpl ?? defaultGet;
  const url = `${DEFAULT_OSM_MAP_ENDPOINT}?bbox=${valid.minLon},${valid.minLat},${valid.maxLon},${valid.maxLat}`;
  const sleepImpl = options.sleepImpl ?? defaultSleep;
  let xml: string;
  try {
    xml = await getImpl(url, timeoutMs);
  } catch (err) {
    const waitS = retryAfterSeconds(err);
    const maxWaitS = options.maxRetryWaitS ?? 20;
    if (waitS === null || waitS > maxWaitS) throw err;
    await sleepImpl(Math.max(1, waitS) * 1000);
    xml = await getImpl(url, timeoutMs);
  }
  if (!xml.includes('<osm')) {
    throw new Error(`OSM map returned non-XML: ${xml.slice(0, 200)}`);
  }
  return parseOsmMapXml(xml);
}

/** OSM map API caps a request at 50,000 nodes, so dense cells are fetched in quarters. */
export async function fetchOsmMapCovering(
  bbox: AreaBbox,
  options: FetchOsmMapOptions = {},
  depth = 0,
): Promise<OverpassResponse> {
  try {
    return await fetchOsmMapArea(bbox, options);
  } catch (err) {
    if (!tooManyNodes(err) || depth >= 4) throw err;
    const parts = await Promise.all(
      splitBbox(bbox).map((part) => fetchOsmMapCovering(part, options, depth + 1)),
    );
    return mergeOsmResponses(parts);
  }
}
