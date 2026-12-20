import { TimeResponse, VisibilityResponse, config } from '@kohra/core/contracts';
import { describe, expect, it } from 'vitest';
import { createTimeApiHandler, createVisibilityApiHandler } from '../src/api';
import { visibilityLevel } from '../src/domain/bands';
import { gridCell } from '../src/domain/cell';
import { parseOpenMeteo } from '../src/adapters/open-meteo';
import { getVisibility, refreshRequested, resetInflight } from '../src/run';
import { FakeWeather, MemoryStore, httpEvent, runtimeOf } from './fakes';

const NOW = Date.UTC(2026, 11, 20, 0, 30, 0);

describe('visibility service', () => {
  it('FR-SPD-07 visibility bands follow IMD metres', () => {
    expect(visibilityLevel(config.fog.onM + 1)).toBe('CLEAR');
    expect(visibilityLevel(config.fog.onM)).toBe('SHALLOW');
    expect(visibilityLevel(config.vis.shallowM + 1)).toBe('SHALLOW');
    expect(visibilityLevel(config.vis.shallowM)).toBe('MODERATE');
    expect(visibilityLevel(config.vis.moderateM + 1)).toBe('MODERATE');
    expect(visibilityLevel(config.vis.moderateM)).toBe('DENSE');
    expect(visibilityLevel(config.vis.denseM + 1)).toBe('DENSE');
    expect(visibilityLevel(config.vis.denseM)).toBe('VERY_DENSE');
    expect(visibilityLevel(0)).toBe('VERY_DENSE');
  });

  it('FR-SPD-01 rounds lat and lon to the 0.1 degree cell', () => {
    expect(gridCell(28.14, 77.04)).toEqual({
      lat: 28.1,
      lon: 77,
      id: '28.1_77.0',
      pk: 'CELL#28.1_77.0',
    });
    expect(gridCell(28.16, 77.06).id).toBe('28.2_77.1');
  });

  it('FR-SPD-01 cache miss fetches Open-Meteo and stores the cell for 30 minutes', async () => {
    resetInflight();
    const runtime = runtimeOf({ clock: runtimeOf({}).clock });
    runtime.clock.current = NOW;
    runtime.weather.defaultVis = 150;
    const body = await getVisibility(runtime, 28.14, 77.04);
    expect(VisibilityResponse.parse(body).now.vis).toBe(150);
    expect(body.now.level).toBe('DENSE');
    expect(body.cell).toBe('28.1_77.0');
    expect(body.source).toBe('open-meteo');
    expect(runtime.weather.calls).toBe(1);
    const stored = await runtime.store.get('CELL#28.1_77.0');
    expect(stored?.fetchedAt).toBe(NOW);
    expect(stored?.ttl).toBe(Math.floor(NOW / 1000) + config.vis.cacheDdbMin * 60);
    expect(stored?.lastRequested).toBe(NOW);
  });

  it('FR-SPD-01 a fresh cache hit does not call Open-Meteo', async () => {
    resetInflight();
    const runtime = runtimeOf({});
    runtime.clock.current = NOW;
    await getVisibility(runtime, 28.1, 77.0);
    runtime.clock.current = NOW + 60_000;
    const body = await getVisibility(runtime, 28.1, 77.0);
    expect(runtime.weather.calls).toBe(1);
    expect(body.source).toBe('cache');
    expect(body.now.at).toBe(Date.UTC(2026, 11, 20, 0, 0, 0));
    expect(runtime.metrics.hits).toBe(1);
    const stored = await runtime.store.get('CELL#28.1_77.0');
    expect(stored?.lastRequested).toBe(NOW + 60_000);
  });

  it('FR-SPD-01 Open-Meteo failure returns the last cached value', async () => {
    resetInflight();
    const runtime = runtimeOf({});
    runtime.clock.current = NOW;
    runtime.weather.defaultVis = 400;
    await getVisibility(runtime, 28.1, 77.0);
    runtime.clock.current = NOW + (config.vis.cacheDdbMin + 1) * 60 * 1000;
    runtime.weather.fail = true;
    const body = await getVisibility(runtime, 28.1, 77.0);
    expect(body.now.vis).toBe(400);
    expect(body.source).toBe('stale');
    expect(runtime.metrics.errors).toBe(1);
  });

  it('FR-SPD-01 Open-Meteo failure with no cache returns the 1000 m fallback', async () => {
    resetInflight();
    const runtime = runtimeOf({});
    runtime.clock.current = NOW;
    runtime.weather.fail = true;
    const body = await getVisibility(runtime, 28.1, 77.0);
    expect(body.now.vis).toBe(config.vis.defaultM);
    expect(body.source).toBe('fallback');
    expect(runtime.metrics.errors).toBe(1);
  });

  it('FR-SPD-01 concurrent GETs for the same cell make one Open-Meteo request', async () => {
    resetInflight();
    const weather = new FakeWeather();
    weather.delayMs = 20;
    const runtime = runtimeOf({ weather, store: new MemoryStore() });
    runtime.clock.current = NOW;
    const [a, b] = await Promise.all([
      getVisibility(runtime, 28.1, 77.0),
      getVisibility(runtime, 28.12, 77.02),
    ]);
    expect(weather.calls).toBe(1);
    expect(a.cell).toBe(b.cell);
  });

  it('FR-SPD-01 refresh re-fetches recently requested cells in batches of 50', async () => {
    resetInflight();
    const runtime = runtimeOf({});
    runtime.clock.current = NOW;
    const total = config.vis.refreshBatchCells + 1;
    for (let i = 0; i < total; i += 1) {
      const lat = 10 + i * config.vis.cellDeg;
      await getVisibility(runtime, lat, 77.0);
    }
    expect(runtime.weather.calls).toBe(total);
    runtime.weather.calls = 0;
    runtime.weather.batchSizes = [];
    runtime.clock.current = NOW + config.vis.refreshMin * 60 * 1000;
    const refreshed = await refreshRequested(runtime);
    expect(refreshed).toBe(total);
    expect(runtime.weather.batchSizes).toEqual([config.vis.refreshBatchCells, 1]);
  });

  it('FR-SPD-01 refresh skips cells requested more than an hour ago', async () => {
    resetInflight();
    const runtime = runtimeOf({});
    runtime.clock.current = NOW;
    await getVisibility(runtime, 28.1, 77.0);
    runtime.weather.calls = 0;
    runtime.clock.current = NOW + (config.vis.refreshRequestedWithinMin + 1) * 60 * 1000;
    const refreshed = await refreshRequested(runtime);
    expect(refreshed).toBe(0);
    expect(runtime.weather.calls).toBe(0);
  });

  it('FR-SPD-07 worst3h is the worst fog level in the next 3 hours', async () => {
    resetInflight();
    const runtime = runtimeOf({});
    runtime.clock.current = NOW;
    runtime.weather.hourly = [2000, 800, 400, 40, 2000, 2000, 2000, 2000, 2000, 2000, 2000, 2000];
    const body = await getVisibility(runtime, 28.1, 77.0);
    expect(body.worst3h.level).toBe('VERY_DENSE');
    expect(body.outlook.length).toBeGreaterThan(0);
  });

  it('FR-SPD-01 invalid lat or lon returns a 400 RFC 7807 problem document', async () => {
    resetInflight();
    const api = createVisibilityApiHandler({ runtime: runtimeOf({}) });
    const missing = await api(httpEvent({ path: '/api/v1/visibility' }));
    expect(missing.statusCode).toBe(400);
    expect(missing.headers['content-type']).toBe('application/problem+json');
    expect(missing.headers['cache-control']).toBe('no-store');
    expect(JSON.parse(missing.body)).toMatchObject({ status: 400, title: 'Bad Request' });

    const bad = await api(
      httpEvent({ path: '/api/v1/visibility', query: { lat: 'x', lon: '77' } }),
    );
    expect(bad.statusCode).toBe(400);

    const range = await api(
      httpEvent({ path: '/api/v1/visibility', query: { lat: '91', lon: '77' } }),
    );
    expect(range.statusCode).toBe(400);
  });

  it('FR-SPD-01 GET /api/v1/visibility returns the contract body from cache on the second call', async () => {
    resetInflight();
    const runtime = runtimeOf({});
    runtime.clock.current = NOW;
    const api = createVisibilityApiHandler({ runtime });
    const first = await api(
      httpEvent({ path: '/api/v1/visibility', query: { lat: '28.1', lon: '77.0' } }),
    );
    expect(first.statusCode).toBe(200);
    VisibilityResponse.parse(JSON.parse(first.body));
    const second = await api(
      httpEvent({ path: '/api/v1/visibility', query: { lat: '28.1', lon: '77.0' } }),
    );
    expect(JSON.parse(second.body)).toMatchObject({ source: 'cache' });
    expect(first.headers['cache-control']).toBe(`max-age=${String(config.vis.cacheCfMin * 60)}`);
    expect(second.headers['cache-control']).toBe(`max-age=${String(config.vis.cacheCfMin * 60)}`);
    expect(runtime.weather.calls).toBe(1);
  });

  it('FR-SPD-01 a cache hit re-slices now from the stored 15-minute series', async () => {
    resetInflight();
    const runtime = runtimeOf({});
    runtime.clock.current = Date.UTC(2026, 11, 20, 0, 7, 0);
    runtime.weather.stepMs = 900_000;
    runtime.weather.hourly = Array.from({ length: config.vis.outlookHours * 4 }, (_, index) =>
      index === 1 ? 80 : 800,
    );
    const first = await getVisibility(runtime, 28.1, 77.0);
    expect(first.now.vis).toBe(800);
    expect(first.now.at).toBe(Date.UTC(2026, 11, 20, 0, 0, 0));
    runtime.clock.current = Date.UTC(2026, 11, 20, 0, 16, 0);
    const second = await getVisibility(runtime, 28.1, 77.0);
    expect(runtime.weather.calls).toBe(1);
    expect(second.source).toBe('cache');
    expect(second.now.vis).toBe(80);
    expect(second.now.at).toBe(Date.UTC(2026, 11, 20, 0, 15, 0));
  });

  it('FR-SPD-01 fallback and stale visibility responses are not cached for 15 minutes', async () => {
    resetInflight();
    const runtime = runtimeOf({});
    runtime.clock.current = NOW;
    runtime.weather.fail = true;
    const api = createVisibilityApiHandler({ runtime });
    const fallback = await api(
      httpEvent({ path: '/api/v1/visibility', query: { lat: '28.1', lon: '77.0' } }),
    );
    expect(fallback.statusCode).toBe(200);
    expect(JSON.parse(fallback.body)).toMatchObject({ source: 'fallback' });
    expect(fallback.headers['cache-control']).toBe('no-store');

    runtime.weather.fail = false;
    runtime.weather.defaultVis = 400;
    await getVisibility(runtime, 28.1, 77.0);
    runtime.clock.current = NOW + (config.vis.cacheDdbMin + 1) * 60 * 1000;
    runtime.weather.fail = true;
    const stale = await api(
      httpEvent({ path: '/api/v1/visibility', query: { lat: '28.1', lon: '77.0' } }),
    );
    expect(JSON.parse(stale.body)).toMatchObject({ source: 'stale' });
    expect(stale.headers['cache-control']).toBe('no-store');
  });

  it('FR-SPD-01 GET /api/v1/time returns server time in milliseconds', async () => {
    const api = createTimeApiHandler(() => NOW);
    const result = await api(httpEvent({ path: '/api/v1/time' }));
    expect(result.statusCode).toBe(200);
    expect(TimeResponse.parse(JSON.parse(result.body)).now).toBe(NOW);
  });

  it('NFR-15 Open-Meteo hourly visibility parses as metres for one cell or many', () => {
    const one = parseOpenMeteo(
      {
        hourly: {
          time: ['2026-12-20T00:00', '2026-12-20T01:00'],
          visibility: [1200, 80],
        },
      },
      1,
    );
    expect(one[0]?.points[1]?.vis).toBe(80);
    const many = parseOpenMeteo(
      [
        { hourly: { time: ['2026-12-20T00:00'], visibility: [500] } },
        { hourly: { time: ['2026-12-20T00:00'], visibility: [40] } },
      ],
      2,
    );
    expect(many).toHaveLength(2);
  });

  it('FR-SPD-01 Open-Meteo 15-minute visibility is preferred over the hourly series', () => {
    const parsed = parseOpenMeteo(
      {
        hourly: { time: ['2026-12-20T00:00'], visibility: [1200] },
        minutely_15: { time: ['2026-12-20T00:15'], visibility: [80] },
      },
      1,
    );
    expect(parsed[0]?.points).toEqual([{ t: Date.UTC(2026, 11, 20, 0, 15, 0), vis: 80 }]);
  });
});
