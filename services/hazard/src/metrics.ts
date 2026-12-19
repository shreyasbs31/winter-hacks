import type { MetricPoint } from './types';

function unit(name: MetricPoint['name']): 'Count' | 'Milliseconds' | 'Seconds' {
  if (name.endsWith('Ms')) return 'Milliseconds';
  if (name.endsWith('S')) return 'Seconds';
  return 'Count';
}

/** Embedded metric format on stdout (TD 17.1). No positions and no device ids. */
export function emitMetrics(stage: string, points: readonly MetricPoint[], now: number): void {
  const namespace = `KOHRA/${stage}`;
  for (const point of points) {
    const dimensions = point.dimensions ?? {};
    const names = Object.keys(dimensions).sort();
    const line: Record<string, unknown> = {
      _aws: {
        Timestamp: now,
        CloudWatchMetrics: [
          {
            Namespace: namespace,
            Dimensions: [names],
            Metrics: [{ Name: point.name, Unit: unit(point.name) }],
          },
        ],
      },
      [point.name]: point.value,
    };
    for (const name of names) line[name] = dimensions[name];
    console.log(JSON.stringify(line));
  }
}

/** A hazard line carries `hz`, `clusterId` and `home` only (TD 17.2). */
export function logHazard(fields: {
  readonly home: string;
  readonly clusterIds: readonly string[];
  readonly hzs: readonly string[];
}): void {
  console.log(JSON.stringify({ level: 'info', ...fields }));
}
