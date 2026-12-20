import { useState } from 'react';
import type { IncidentDetail } from '@kohra/core/contracts';
import { levelOfIncident } from '../model/incidents';
import type { ConsoleSession, ConsoleSnapshot } from '../session/console-session';

export function IncidentsPage({
  session,
  state,
}: {
  readonly session: ConsoleSession;
  readonly state: ConsoleSnapshot;
}) {
  const [openId, setOpenId] = useState<string | null>(null);
  const [detail, setDetail] = useState<IncidentDetail | null>(null);
  const [detailError, setDetailError] = useState<string | null>(null);
  const clusterMap = new Map(state.clusters.map((cluster) => [cluster.id, cluster]));

  async function open(id: string) {
    setOpenId(id);
    setDetail(null);
    setDetailError(null);
    try {
      const loaded = await session.loadIncident(id);
      setDetail(loaded);
    } catch (err) {
      setDetailError(err instanceof Error ? err.message : 'Could not load the incident timeline.');
    }
  }

  return (
    <section className="split">
      <div>
        <h2>Incidents</h2>
        {!state.apiReady && (
          <p className="empty" role="status">
            Incident API is not configured on this stage. The list fills from MQTT when connected.
          </p>
        )}
        {state.incidents.length === 0 && <p className="muted">No incidents.</p>}
        <ul className="incident-list">
          {state.incidents.map((incident) => {
            const lvl = levelOfIncident(incident, clusterMap);
            return (
              <li key={incident.id}>
                <button type="button" onClick={() => void open(incident.id)}>
                  <strong>{lvl ?? incident.kind}</strong>
                  <span>
                    {incident.status} · {incident.roadName ?? 'Unnamed road'}
                  </span>
                  <span className="muted">{new Date(incident.updated).toLocaleString()}</span>
                </button>
              </li>
            );
          })}
        </ul>
      </div>
      {openId && (
        <aside className="drawer">
          <header>
            <h3>Incident {openId}</h3>
            <button type="button" className="secondary" onClick={() => setOpenId(null)}>
              Close
            </button>
          </header>
          {detail ? (
            <>
              <p>
                {detail.kind} · {detail.status} · SOS {detail.sos}
              </p>
              <p>
                {detail.roadName ?? 'Unnamed road'} · {detail.members} members · queue{' '}
                {Math.round(detail.qlen)} m
              </p>
              <h4>Timeline</h4>
              <ol>
                {detail.timeline.map((entry) => (
                  <li key={`${entry.at}-${entry.event}`}>
                    {new Date(entry.at).toLocaleString()} · {entry.event} · {entry.status}
                    {entry.reason ? ` · ${entry.reason}` : ''}
                  </li>
                ))}
              </ol>
            </>
          ) : (
            <p className="muted">
              {detailError
                ? detailError
                : state.apiReady
                  ? 'Loading timeline…'
                  : 'Timeline needs the incident API. Summary is from the live list.'}
            </p>
          )}
        </aside>
      )}
    </section>
  );
}
