import type {
  AlertLevel,
  ClusterChange,
  IncidentChange,
  IncidentSummary,
} from '@kohra/core/contracts';
import { encodeGh5 } from '../adapters/geohash';

const LEVEL_RANK: Readonly<Record<AlertLevel, number>> = {
  RED_PLUS: 3,
  RED: 2,
  AMBER: 1,
};

export function incidentFromChange(
  change: IncidentChange,
  previous: IncidentSummary | undefined,
): IncidentSummary {
  return {
    id: change.id,
    kind: change.kind,
    status: change.status,
    pos: change.pos,
    roadName: change.roadName,
    dir: change.dir,
    clusterId: change.clusterId,
    home: previous?.home ?? encodeGh5(change.pos.lat, change.pos.lon),
    members: change.members,
    qlen: change.qlen,
    sos: change.sos,
    created: previous?.created ?? change.updated,
    updated: change.updated,
  };
}

export function levelOfIncident(
  incident: IncidentSummary,
  clusters: ReadonlyMap<string, ClusterChange>,
): AlertLevel | null {
  return clusters.get(incident.clusterId)?.lvl ?? null;
}

/** FR-CON-03: sort by level, then time. */
export function sortIncidents(
  incidents: readonly IncidentSummary[],
  clusters: ReadonlyMap<string, ClusterChange>,
): IncidentSummary[] {
  return [...incidents].sort((a, b) => {
    const lvlA = levelOfIncident(a, clusters);
    const lvlB = levelOfIncident(b, clusters);
    const rankA = lvlA ? LEVEL_RANK[lvlA] : 0;
    const rankB = lvlB ? LEVEL_RANK[lvlB] : 0;
    if (rankA !== rankB) return rankB - rankA;
    return b.updated - a.updated;
  });
}
