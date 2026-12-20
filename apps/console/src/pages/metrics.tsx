import { useQuery } from '@tanstack/react-query';
import type { HttpPort } from '../adapters/http';
import type { ConsoleSnapshot } from '../session/console-session';

/** FR-CON-05: metrics refresh every 60 s. */
export const METRICS_REFRESH_MS = 60_000;

export function MetricsPage({
  http,
  state,
}: {
  readonly http: HttpPort;
  readonly state: ConsoleSnapshot;
}) {
  const token = state.session?.idToken ?? '';
  const query = useQuery({
    queryKey: ['metrics', token],
    enabled: http.apiConfigured() && token.length > 0,
    refetchInterval: METRICS_REFRESH_MS,
    queryFn: () => http.metrics(token),
  });

  if (!http.apiConfigured()) {
    return (
      <section className="panel">
        <h2>Metrics</h2>
        <p className="empty" role="status">
          Incident API is not configured on this stage (incidentApiDomain is null). Metrics cannot
          load.
        </p>
      </section>
    );
  }

  const data = query.data;
  return (
    <section className="panel">
      <h2>Metrics</h2>
      <p className="muted">Last 15 minutes · refreshes every 60 s</p>
      {query.isPending && <p className="muted">Loading metrics…</p>}
      {query.isError && (
        <p className="error" role="alert">
          {query.error instanceof Error ? query.error.message : 'Could not load metrics.'}
        </p>
      )}
      {data && (
        <dl className="metrics">
          <div>
            <dt>Latency p50</dt>
            <dd>{data.latencyP50 === null ? '—' : `${Math.round(data.latencyP50)} ms`}</dd>
          </div>
          <div>
            <dt>Latency p95</dt>
            <dd>{data.latencyP95 === null ? '—' : `${Math.round(data.latencyP95)} ms`}</dd>
          </div>
          <div>
            <dt>Acknowledgements</dt>
            <dd>{data.acks}</dd>
          </div>
          <div>
            <dt>Active clusters</dt>
            <dd>{data.clusters}</dd>
          </div>
          <div>
            <dt>Unconfirmed</dt>
            <dd>{data.incidents.UNCONFIRMED}</dd>
          </div>
          <div>
            <dt>Confirmed</dt>
            <dd>{data.incidents.CONFIRMED}</dd>
          </div>
          <div>
            <dt>Cancelled</dt>
            <dd>{data.incidents.CANCELLED}</dd>
          </div>
          <div>
            <dt>Resolved</dt>
            <dd>{data.incidents.RESOLVED}</dd>
          </div>
        </dl>
      )}
    </section>
  );
}
