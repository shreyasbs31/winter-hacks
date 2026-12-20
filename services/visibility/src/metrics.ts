/** Embedded metric format on stdout (TD 17.1). No positions. */
export function emitCount(
  stage: string,
  name: 'VisibilityCacheHit' | 'UpstreamWeatherError',
  now: number,
): void {
  const line = {
    _aws: {
      Timestamp: now,
      CloudWatchMetrics: [
        {
          Namespace: `KOHRA/${stage}`,
          Dimensions: [[]],
          Metrics: [{ Name: name, Unit: 'Count' }],
        },
      ],
    },
    [name]: 1,
  };
  console.log(JSON.stringify(line));
}

export function createMetrics(
  stage: string,
  now: () => number,
): {
  cacheHit(): void;
  upstreamError(): void;
} {
  return {
    cacheHit(): void {
      emitCount(stage, 'VisibilityCacheHit', now());
    },
    upstreamError(): void {
      emitCount(stage, 'UpstreamWeatherError', now());
    },
  };
}

export function logInfo(fields: Record<string, string | number | boolean>): void {
  console.log(JSON.stringify({ level: 'info', ...fields }));
}
