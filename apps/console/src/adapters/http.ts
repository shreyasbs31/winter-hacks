import {
  AttachRequest,
  ClustersResponse,
  IncidentDetail,
  IncidentsResponse,
  MetricsResponse,
  type ClusterChange,
  type IncidentDetail as IncidentDetailType,
  type IncidentSummary,
  type MetricsResponse as MetricsResponseType,
  type StageConfig,
} from '@kohra/core/contracts';
import { formatBBox, type BBox } from './geohash';

export interface HttpPort {
  apiConfigured(): boolean;
  attach(identityId: string, idToken: string): Promise<void>;
  clusters(bbox: BBox, idToken: string): Promise<readonly ClusterChange[]>;
  incidents(idToken: string): Promise<readonly IncidentSummary[]>;
  incident(id: string, idToken: string): Promise<IncidentDetailType>;
  metrics(idToken: string): Promise<MetricsResponseType>;
}

export class ApiUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ApiUnavailableError';
  }
}

async function readBody(response: Response): Promise<unknown> {
  const text = await response.text();
  if (text.length === 0) return null;
  try {
    const parsed: unknown = JSON.parse(text);
    return parsed;
  } catch {
    return text;
  }
}

function problemDetail(body: unknown, fallback: string): string {
  if (typeof body === 'object' && body !== null && 'detail' in body) {
    const detail = body.detail;
    if (typeof detail === 'string' && detail.length > 0) return detail;
  }
  return fallback;
}

export function createHttpAdapter(stage: StageConfig): HttpPort {
  const configured = stage.incidentApiDomain !== null;

  async function request(
    path: string,
    idToken: string,
    init?: { method?: string; body?: string },
  ): Promise<unknown> {
    if (!configured) {
      throw new ApiUnavailableError(
        'Incident API is not configured on this stage (incidentApiDomain is null).',
      );
    }
    const headers: Record<string, string> = {
      Accept: 'application/json',
    };
    if (idToken.length > 0) headers['Authorization'] = `Bearer ${idToken}`;
    if (init?.body) headers['Content-Type'] = 'application/json';
    const response = await fetch(path, {
      method: init?.method ?? 'GET',
      headers,
      body: init?.body,
      cache: 'no-store',
    });
    if (response.status === 204) return null;
    const body = await readBody(response);
    if (!response.ok) {
      throw new Error(problemDetail(body, `Request failed (${response.status})`));
    }
    return body;
  }

  return {
    apiConfigured: () => configured,
    async attach(identityId, idToken) {
      const payload = AttachRequest.parse({ identityId });
      await request('/api/v1/iot/attach', idToken, {
        method: 'POST',
        body: JSON.stringify(payload),
      });
    },
    async clusters(bbox, idToken) {
      const query = new URLSearchParams({ bbox: formatBBox(bbox) });
      const body = await request(`/api/v1/clusters?${query}`, idToken);
      return ClustersResponse.parse(body).clusters;
    },
    async incidents(idToken) {
      const collected: IncidentSummary[] = [];
      let next: string | null = null;
      do {
        const query = new URLSearchParams();
        if (next) query.set('next', next);
        const suffix = query.size > 0 ? `?${query}` : '';
        const body = await request(`/api/v1/incidents${suffix}`, idToken);
        const page = IncidentsResponse.parse(body);
        collected.push(...page.incidents);
        next = page.next;
      } while (next);
      return collected;
    },
    async incident(id, idToken) {
      const body = await request(`/api/v1/incidents/${encodeURIComponent(id)}`, idToken);
      return IncidentDetail.parse(body);
    },
    async metrics(idToken) {
      const body = await request('/api/v1/metrics?window=15m', idToken);
      return MetricsResponse.parse(body);
    },
  };
}
