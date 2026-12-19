import {
  CloudWatchClient,
  GetMetricDataCommand,
  type GetMetricDataCommandOutput,
  type MetricDataQuery,
  type MetricDataResult,
} from '@aws-sdk/client-cloudwatch';
import { AlertLevel, type StageName } from '@kohra/core/contracts';
import type { MetricsSnapshot, MetricsWindow } from '../domain/types';

export interface MetricsReader {
  readMetrics(
    window: MetricsWindow,
    nowMs: number,
  ): Promise<Omit<MetricsSnapshot, 'window' | 'incidents'>>;
}

export interface CloudWatchClientLike {
  send(command: GetMetricDataCommand): Promise<GetMetricDataCommandOutput>;
}

function buildQueries(namespace: string, windowSeconds: number): MetricDataQuery[] {
  const queries: MetricDataQuery[] = [
    {
      Id: 'latency_p50_all',
      MetricStat: {
        Metric: { Namespace: namespace, MetricName: 'AlertLatencyMs' },
        Period: windowSeconds,
        Stat: 'p50',
      },
    },
    {
      Id: 'latency_p95_all',
      MetricStat: {
        Metric: { Namespace: namespace, MetricName: 'AlertLatencyMs' },
        Period: windowSeconds,
        Stat: 'p95',
      },
    },
    {
      Id: 'acks_all',
      MetricStat: {
        Metric: { Namespace: namespace, MetricName: 'AlertLatencyMs' },
        Period: windowSeconds,
        Stat: 'SampleCount',
      },
    },
    {
      Id: 'clusters_all',
      MetricStat: {
        Metric: { Namespace: namespace, MetricName: 'ClustersActive' },
        Period: 60,
        Stat: 'Maximum',
      },
    },
  ];

  for (const level of AlertLevel.options) {
    const slug = level.toLowerCase();
    const dims = [{ Name: 'lvl', Value: level }];
    queries.push(
      {
        Id: `latency_p50_${slug}`,
        MetricStat: {
          Metric: { Namespace: namespace, MetricName: 'AlertLatencyMs', Dimensions: dims },
          Period: windowSeconds,
          Stat: 'p50',
        },
      },
      {
        Id: `latency_p95_${slug}`,
        MetricStat: {
          Metric: { Namespace: namespace, MetricName: 'AlertLatencyMs', Dimensions: dims },
          Period: windowSeconds,
          Stat: 'p95',
        },
      },
      {
        Id: `acks_${slug}`,
        MetricStat: {
          Metric: { Namespace: namespace, MetricName: 'AlertLatencyMs', Dimensions: dims },
          Period: windowSeconds,
          Stat: 'SampleCount',
        },
      },
      {
        Id: `clusters_${slug}`,
        MetricStat: {
          Metric: { Namespace: namespace, MetricName: 'ClustersActive', Dimensions: dims },
          Period: 60,
          Stat: 'Maximum',
        },
      },
    );
  }
  return queries;
}

function latestNumber(result: MetricDataResult | undefined): number | null {
  const value = result?.Values?.[0];
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function sumLatest(results: readonly (MetricDataResult | undefined)[]): number | null {
  let total = 0;
  let found = false;
  for (const res of results) {
    const val = latestNumber(res);
    if (val !== null) {
      total += val;
      found = true;
    }
  }
  return found ? total : null;
}

function maxLatest(results: readonly (MetricDataResult | undefined)[]): number | null {
  let max: number | null = null;
  for (const res of results) {
    const val = latestNumber(res);
    if (val !== null && (max === null || val > max)) max = val;
  }
  return max;
}

function weightedAverageLatest(
  pairs: readonly {
    readonly value: MetricDataResult | undefined;
    readonly weight: MetricDataResult | undefined;
  }[],
): number | null {
  let weightedSum = 0;
  let totalWeight = 0;
  let fallbackSum = 0;
  let fallbackCount = 0;
  for (const pair of pairs) {
    const v = latestNumber(pair.value);
    if (v === null) continue;
    const w = latestNumber(pair.weight);
    if (w !== null && w > 0) {
      weightedSum += v * w;
      totalWeight += w;
    } else {
      fallbackSum += v;
      fallbackCount += 1;
    }
  }
  if (totalWeight > 0) return weightedSum / totalWeight;
  return fallbackCount > 0 ? fallbackSum / fallbackCount : null;
}

export function createCloudWatchMetricsReader(args: {
  readonly stage: StageName;
  readonly client?: CloudWatchClientLike;
}): MetricsReader {
  const client: CloudWatchClientLike = args.client ?? new CloudWatchClient({});
  const namespace = `KOHRA/${args.stage}`;

  return {
    async readMetrics(window, nowMs) {
      const output = await client.send(
        new GetMetricDataCommand({
          StartTime: new Date(nowMs - window.seconds * 1000),
          EndTime: new Date(nowMs),
          ScanBy: 'TimestampDescending',
          MetricDataQueries: buildQueries(namespace, window.seconds),
        }),
      );
      const byId = new Map<string, MetricDataResult>();
      for (const res of output.MetricDataResults ?? []) {
        if (res.Id) byId.set(res.Id, res);
      }

      const levelSlugs = AlertLevel.options.map((level) => level.toLowerCase());
      const p50 =
        latestNumber(byId.get('latency_p50_all')) ??
        weightedAverageLatest(
          levelSlugs.map((slug) => ({
            value: byId.get(`latency_p50_${slug}`),
            weight: byId.get(`acks_${slug}`),
          })),
        );
      const p95 =
        latestNumber(byId.get('latency_p95_all')) ??
        maxLatest(levelSlugs.map((slug) => byId.get(`latency_p95_${slug}`)));
      const acks =
        latestNumber(byId.get('acks_all')) ??
        sumLatest(levelSlugs.map((slug) => byId.get(`acks_${slug}`))) ??
        0;
      const clusters =
        latestNumber(byId.get('clusters_all')) ??
        sumLatest(levelSlugs.map((slug) => byId.get(`clusters_${slug}`))) ??
        0;

      return {
        latencyP50: p50 !== null ? Math.round(p50 * 100) / 100 : null,
        latencyP95: p95 !== null ? Math.round(p95 * 100) / 100 : null,
        acks: Math.round(acks),
        clusters: Math.round(clusters),
      };
    },
  };
}
