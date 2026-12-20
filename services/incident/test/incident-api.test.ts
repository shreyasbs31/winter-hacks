import type { ClusterChange } from '@kohra/core/contracts';
import { describe, expect, it } from 'vitest';
import { buildSamples, toLambdaEvents } from '../../../tools/sample-domain-events/src/samples';
import { encodeGeohash5 } from '../src/domain/geohash';
import { createIncidentApiHandler } from '../src/handlers/api';
import { createEventBridgeHandler } from '../src/handlers/eventbridge';
import {
  createLogCapture,
  FakeMetricsReader,
  InMemoryClusterReader,
  InMemoryIncidentRepository,
  makeApiEvent,
  RecordingIncidentPublisher,
} from './fakes';

const now = 1_766_030_400_000;

const sampleCluster: ClusterChange = {
  id: 'C-01JFXA0000CRASH0000000000A',
  lvl: 'RED_PLUS',
  kind: 'CRASH',
  state: 'ACTIVE',
  road: { way: 123456789, dir: 1, layer: 0, cls: 'motorway' },
  head: { lat: 28.07121, lon: 77.03452, way: 123456789, dir: 1, layer: 0, s: 1534.2 },
  tail: { lat: 28.07433, lon: 77.03401, way: 123456789, dir: 1, layer: 0, s: 1189.0 },
  qlen: 345,
  members: 3,
  warned: 12,
  hzs: ['01JFXA0000CRASH0000000000A'],
  since: now,
  updated: now + 60_000,
  expires: now + 1_800_000,
  gh5: 'tsyz8',
};

async function seedRepo(): Promise<InMemoryIncidentRepository> {
  const repo = new InMemoryIncidentRepository();
  const publisher = new RecordingIncidentPublisher();
  const eventHandler = createEventBridgeHandler({ stage: 'dev', repo, publisher });
  for (const ev of toLambdaEvents(buildSamples(now))) {
    await eventHandler(ev);
  }
  return repo;
}

describe('incident HTTP API', () => {
  it('FR-CON-01 rejects unauthenticated callers with 401 and non-responder groups with 403 RFC 7807', async () => {
    const repo = await seedRepo();
    const api = createIncidentApiHandler({
      incidents: repo,
      clusters: new InMemoryClusterReader([sampleCluster]),
      metrics: new FakeMetricsReader(),
    });

    const unauth = await api(makeApiEvent({ path: '/api/v1/incidents', claims: null }));
    expect(unauth.statusCode).toBe(401);
    expect(unauth.headers?.['content-type']).toBe('application/problem+json');
    expect(JSON.parse(unauth.body ?? '{}')).toMatchObject({ status: 401, title: 'Unauthorized' });

    const driver = await api(
      makeApiEvent({
        path: '/api/v1/incidents',
        claims: { sub: 'drv-1', 'cognito:groups': ['drivers'] },
      }),
    );
    expect(driver.statusCode).toBe(403);
    expect(driver.headers?.['content-type']).toBe('application/problem+json');
    expect(JSON.parse(driver.body ?? '{}')).toMatchObject({ status: 403, title: 'Forbidden' });

    const adminBracket = await api(
      makeApiEvent({
        path: '/api/v1/incidents',
        claims: { sub: 'adm-1', 'cognito:groups': '[admins]' },
      }),
    );
    expect(adminBracket.statusCode).toBe(200);

    const adminJson = await api(
      makeApiEvent({
        path: '/api/v1/incidents',
        claims: { sub: 'adm-1', 'cognito:groups': '["admins"]' },
      }),
    );
    expect(adminJson.statusCode).toBe(200);
  });

  it('FR-CON-03 lists incidents sorted by level then time with status/bbox filtering and returns detail timeline', async () => {
    const repo = await seedRepo();
    const api = createIncidentApiHandler({
      incidents: repo,
      clusters: new InMemoryClusterReader([sampleCluster]),
      metrics: new FakeMetricsReader(),
    });

    const listRes = await api(makeApiEvent({ path: '/api/v1/incidents', query: { limit: '2' } }));
    expect(listRes.statusCode).toBe(200);
    const page1 = JSON.parse(listRes.body ?? '{}') as {
      incidents: { id: string; kind: string; timeline?: unknown }[];
      next: string | null;
    };
    expect(page1.incidents).toHaveLength(2);
    expect(page1.incidents[0]?.id).toBe('I-01JFXA0000CRASH0000000000A');
    expect(page1.incidents[1]?.id).toBe('I-01JFXA0000CANCE0000000000B');
    expect(page1.incidents[0]?.timeline).toBeUndefined();
    expect(page1.next).toBe('2');

    const page2Res = await api(
      makeApiEvent({ path: '/api/v1/incidents', query: { limit: '2', next: page1.next ?? '' } }),
    );
    const page2 = JSON.parse(page2Res.body ?? '{}') as {
      incidents: { id: string; kind: string }[];
      next: string | null;
    };
    expect(page2.incidents.map((i) => i.id)).toEqual(['P-C-01JFXA0000CRASH0000000000A']);
    expect(page2.next).toBeNull();

    const filteredRes = await api(
      makeApiEvent({
        path: '/api/v1/incidents',
        query: { status: 'CANCELLED', bbox: '77.0,28.0,77.1,28.1' },
      }),
    );
    const filtered = JSON.parse(filteredRes.body ?? '{}') as { incidents: { id: string }[] };
    expect(filtered.incidents.map((i) => i.id)).toEqual(['I-01JFXA0000CANCE0000000000B']);

    const detailRes = await api(
      makeApiEvent({
        path: '/api/v1/incidents/I-01JFXA0000CRASH0000000000A',
        pathParameters: { id: 'I-01JFXA0000CRASH0000000000A' },
      }),
    );
    expect(detailRes.statusCode).toBe(200);
    const detail = JSON.parse(detailRes.body ?? '{}') as {
      id: string;
      timeline: { event: string }[];
    };
    expect(detail.timeline.map((t) => t.event)).toEqual([
      'CrashReported',
      'CrashConfirmed',
      'ClusterEnded',
    ]);
  });

  it('FR-CON-03 returns RFC 7807 400 on invalid parameters and 404 on unknown incident ID', async () => {
    const repo = await seedRepo();
    const api = createIncidentApiHandler({
      incidents: repo,
      clusters: new InMemoryClusterReader([sampleCluster]),
      metrics: new FakeMetricsReader(),
    });

    const badStatus = await api(
      makeApiEvent({ path: '/api/v1/incidents', query: { status: 'BOGUS' } }),
    );
    expect(badStatus.statusCode).toBe(400);
    expect(badStatus.headers?.['content-type']).toBe('application/problem+json');

    const badId = await api(
      makeApiEvent({
        path: '/api/v1/incidents/not-valid',
        pathParameters: { id: 'not-valid' },
      }),
    );
    expect(badId.statusCode).toBe(400);

    const missingId = await api(
      makeApiEvent({
        path: '/api/v1/incidents/I-01JFXA9999MISSN0000000000Z',
        pathParameters: { id: 'I-01JFXA9999MISSN0000000000Z' },
      }),
    );
    expect(missingId.statusCode).toBe(404);
    expect(missingId.headers?.['content-type']).toBe('application/problem+json');
  });

  it('FR-CON-03 encodes geohash5 and serves active clusters within bbox without PII', async () => {
    expect(encodeGeohash5(28.07121, 77.03452)).toBe('tsyz8');
    expect(encodeGeohash5(28.125, 77.16796875)).toBe('tsyzg');

    const repo = await seedRepo();
    const api = createIncidentApiHandler({
      incidents: repo,
      clusters: new InMemoryClusterReader([sampleCluster]),
      metrics: new FakeMetricsReader(),
    });

    const missingBbox = await api(makeApiEvent({ path: '/api/v1/clusters' }));
    expect(missingBbox.statusCode).toBe(400);

    const badBbox = await api(
      makeApiEvent({ path: '/api/v1/clusters', query: { bbox: '78,28,77,29' } }),
    );
    expect(badBbox.statusCode).toBe(400);

    const ok = await api(
      makeApiEvent({ path: '/api/v1/clusters', query: { bbox: '77.0,28.0,77.1,28.1' } }),
    );
    expect(ok.statusCode).toBe(200);
    const body = JSON.parse(ok.body ?? '{}') as { clusters: ClusterChange[] };
    expect(body.clusters).toHaveLength(1);
    expect(body.clusters[0]?.id).toBe(sampleCluster.id);
  });

  it('FR-CON-05 serves metrics combining CloudWatch latency/acks/clusters with incident status counts', async () => {
    const repo = await seedRepo();
    const api = createIncidentApiHandler({
      incidents: repo,
      clusters: new InMemoryClusterReader([sampleCluster]),
      metrics: new FakeMetricsReader({ latencyP50: 380, latencyP95: 890, acks: 21, clusters: 1 }),
    });

    const badWindow = await api(
      makeApiEvent({ path: '/api/v1/metrics', query: { window: '99h' } }),
    );
    expect(badWindow.statusCode).toBe(400);

    const ok = await api(makeApiEvent({ path: '/api/v1/metrics', query: { window: '15m' } }));
    expect(ok.statusCode).toBe(200);
    expect(JSON.parse(ok.body ?? '{}')).toEqual({
      window: '15m',
      latencyP50: 380,
      latencyP95: 890,
      acks: 21,
      clusters: 1,
      incidents: {
        UNCONFIRMED: 0,
        CONFIRMED: 0,
        CANCELLED: 1,
        RESOLVED: 2,
      },
    });
  });

  it('NFR-07, NFR-08 HTTP API logs contain zero tokens, device IDs, or coordinates', async () => {
    const repo = await seedRepo();
    const { logger, lines } = createLogCapture();
    const api = createIncidentApiHandler({
      incidents: repo,
      clusters: new InMemoryClusterReader([sampleCluster]),
      metrics: new FakeMetricsReader(),
      logger,
    });

    await api(
      makeApiEvent({
        path: '/api/v1/clusters',
        query: { bbox: '77.0,28.0,77.1,28.1' },
        claims: { sub: 'secret-user-sub', 'cognito:groups': ['responders'] },
      }),
    );

    const text = lines.join('\n');
    expect(text).not.toContain('secret-user-sub');
    expect(text).not.toContain('28.07121');
    expect(text).not.toContain('77.03452');
  });
});
