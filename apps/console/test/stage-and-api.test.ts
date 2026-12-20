import { ClustersResponse, MetricsResponse, StageConfig } from '@kohra/core/contracts';
import { describe, expect, it } from 'vitest';
import { createHttpAdapter } from '../src/adapters/http';
import { loadActiveStage, resolveStageConfig } from '../src/adapters/stage';
import { METRICS_REFRESH_MS } from '../src/pages/metrics';
import demoStageRaw from '../../../stages/demo.json';
import localStageRaw from '../../../stages/local.json';
import sbxStageRaw from '../../../stages/sbx-muhir.json';

describe('stage and API empty states', () => {
  it('FR-CON-02 sandbox stage files load instead of falling back to local', () => {
    expect(loadActiveStage('sbx-muhir', null).stage).toBe('sbx-muhir');
    expect(loadActiveStage('sbx-shreyas', null).stage).toBe('sbx-shreyas');
  });

  it('FR-CON-06 simulator is enabled on local and demo and can be absent', () => {
    expect(StageConfig.parse(localStageRaw).simulation).toBe(true);
    expect(StageConfig.parse(demoStageRaw).simulation).toBe(true);
    expect(StageConfig.parse({ ...sbxStageRaw, simulation: false }).simulation).toBe(false);
  });

  it('FR-CON-05 FR-SIM-08 metrics refresh every 60 s and carry latency percentiles', () => {
    expect(METRICS_REFRESH_MS).toBe(60_000);
    expect(
      MetricsResponse.parse({
        window: '15m',
        latencyP50: 800,
        latencyP95: 1400,
        acks: 12,
        clusters: 2,
        incidents: {
          UNCONFIRMED: 0,
          CONFIRMED: 1,
          CANCELLED: 0,
          RESOLVED: 0,
        },
      }).latencyP95,
    ).toBe(1400);
  });

  it('FR-CON-02 local stage REST stays unavailable when incidentApiDomain is null', async () => {
    const stage = resolveStageConfig(localStageRaw, null);
    expect(stage.brokerUrl).toBeTruthy();
    expect(stage.incidentApiDomain).toBeNull();
    const http = createHttpAdapter(stage);
    expect(http.apiConfigured()).toBe(false);
    await expect(
      http.clusters({ minLon: 77, minLat: 28, maxLon: 77.1, maxLat: 28.1 }, 'tok'),
    ).rejects.toThrow(/incidentApiDomain is null/);
  });

  it('FR-CON-02 first paint clusters parse with ClustersResponse', () => {
    const parsed = ClustersResponse.parse({ clusters: [] });
    expect(parsed.clusters).toEqual([]);
  });
});
