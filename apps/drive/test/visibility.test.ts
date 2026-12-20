import { VisibilityResponse, type StageConfig } from '@kohra/core/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cellQueryValue, createVisibilityAdapter, roundCell } from '../src/adapters/browser';

const stage: StageConfig = {
  stage: 'dev',
  region: 'ap-south-1',
  identityPoolId: null,
  iotEndpoint: null,
  userPoolId: null,
  userPoolClientId: null,
  webOrigin: null,
  testAreas: true,
  simulation: true,
  visibilityApiDomain: 'visibility.example.com',
  incidentApiDomain: null,
};

const FORECAST_AT = Date.UTC(2026, 11, 20, 0, 15, 0);

function forecastBody() {
  return VisibilityResponse.parse({
    cell: '28.1_77.0',
    now: { vis: 80, level: 'DENSE', at: FORECAST_AT },
    outlook: [{ t: FORECAST_AT, vis: 80, level: 'DENSE' }],
    worst3h: { level: 'DENSE', from: FORECAST_AT, to: FORECAST_AT + 3_600_000 },
    source: 'open-meteo',
  });
}

describe('visibility cell rounding', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('FR-SPD-01 phones round latitude and longitude to the 0.1 degree cell', () => {
    expect(roundCell(28.07121)).toBe(28.1);
    expect(roundCell(77.03452)).toBe(77.0);
    expect(roundCell(13.3525)).toBe(13.4);
    expect(roundCell(74.7928)).toBe(74.8);
    expect(cellQueryValue(77.03452)).toBe('77.0');
    expect(cellQueryValue(28.07121)).toBe('28.1');
  });

  it('FR-SPD-01 Drive parses the contract visibility body and records the fetch time', async () => {
    const fetchMock = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      expect(url).toBe('/api/v1/visibility?lat=28.1&lon=77.0');
      expect(init?.cache).toBe('no-store');
      return Promise.resolve(
        new Response(JSON.stringify(forecastBody()), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
      );
    });
    vi.stubGlobal('fetch', fetchMock);
    const before = Date.now();
    const result = await createVisibilityAdapter(stage).fetchVisibility({
      lat: 28.07121,
      lon: 77.03452,
    });
    expect(result?.visM).toBe(80);
    expect(result?.fromCache).toBe(false);
    expect(result?.fetchedAtMs).toBeGreaterThanOrEqual(before);
    expect(result?.fetchedAtMs).toBeLessThanOrEqual(Date.now());
  });

  it('FR-SPD-01 Drive rejects a visibility body that is not the contract schema', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() =>
        Promise.resolve(new Response(JSON.stringify({ now: { vis: 80 } }), { status: 200 })),
      ),
    );
    const result = await createVisibilityAdapter(stage).fetchVisibility({
      lat: 28.07121,
      lon: 77.03452,
    });
    expect(result).toBeNull();
  });
});
