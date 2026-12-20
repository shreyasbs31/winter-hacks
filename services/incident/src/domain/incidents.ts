import {
  HazardDomainEvent,
  IncidentChange,
  IncidentId,
  type ClusterId,
  type DomainEventDetail,
  type DomainEventName,
  type Gh5,
  type IncidentStatus,
  type StageName,
} from '@kohra/core/contracts';
import {
  computeIncidentTtlSeconds,
  type BBox,
  type IncidentCountsByStatus,
  type IncidentRecord,
} from './types';

export type PutIfAbsentResult = 'created' | 'already_exists';

export interface IncidentCondition {
  readonly status: IncidentStatus;
  readonly sos: IncidentRecord['sos'];
  readonly updated: number;
}

export interface IncidentQueryResult {
  readonly items: readonly IncidentRecord[];
  readonly next: string | null;
}

export interface ClusterEndedMarker {
  readonly clusterId: ClusterId;
  readonly home: Gh5;
  readonly at: number;
  readonly reason: 'CLEARED' | 'EXPIRED';
}

export interface IncidentRepository {
  createIfAbsent(record: IncidentRecord): Promise<PutIfAbsentResult>;
  getById(id: IncidentId): Promise<IncidentRecord | null>;
  updateConditional(record: IncidentRecord, expected: IncidentCondition): Promise<boolean>;
  markPublished(id: IncidentId, version: IncidentCondition): Promise<void>;
  listByCluster(clusterId: ClusterId): Promise<readonly IncidentRecord[]>;
  markClusterEnded(marker: ClusterEndedMarker): Promise<void>;
  getClusterEnded(clusterId: ClusterId): Promise<ClusterEndedMarker | null>;
  queryIncidents(query: {
    readonly status?: IncidentStatus;
    readonly bbox?: BBox;
    readonly limit: number;
    readonly next?: string;
  }): Promise<IncidentQueryResult>;
  countByStatus(): Promise<IncidentCountsByStatus>;
}

export interface IncidentPublisher {
  publish(stage: StageName, change: IncidentChange): Promise<void>;
}

export class IncidentNotFoundForTransitionError extends Error {
  readonly incidentId: IncidentId;

  constructor(incidentId: IncidentId) {
    super(`Incident ${incidentId} not found for state transition`);
    this.name = 'IncidentNotFoundForTransitionError';
    this.incidentId = incidentId;
  }
}

export function crashIncidentId(hz: string): IncidentId {
  return IncidentId.parse(`I-${hz}`);
}

export function pileupIncidentId(clusterId: ClusterId): IncidentId {
  return IncidentId.parse(`P-${clusterId}`);
}

export function buildCrashReportedIncident(
  detail: DomainEventDetail<'CrashReported'>,
): IncidentRecord {
  return {
    id: crashIncidentId(detail.hz),
    kind: 'CRASH',
    status: 'UNCONFIRMED',
    pos: { lat: detail.pos.lat, lon: detail.pos.lon },
    roadName: detail.roadName,
    dir: detail.hdg,
    clusterId: detail.clusterId,
    home: detail.home,
    members: 1,
    qlen: 0,
    sos: 'PROMPTED',
    timeline: [
      {
        at: detail.at,
        status: 'UNCONFIRMED',
        sos: 'PROMPTED',
        event: 'CrashReported',
      },
    ],
    created: detail.at,
    updated: detail.at,
    ttl: computeIncidentTtlSeconds(detail.at),
  };
}

export function buildPileupFormingIncident(
  detail: DomainEventDetail<'PileupForming'>,
): IncidentRecord {
  return {
    id: pileupIncidentId(detail.clusterId),
    kind: 'PILEUP',
    status: 'CONFIRMED',
    pos: { lat: detail.pos.lat, lon: detail.pos.lon },
    roadName: detail.roadName,
    dir: detail.hdg,
    clusterId: detail.clusterId,
    home: detail.home,
    members: detail.members,
    qlen: detail.qlen,
    sos: 'NONE',
    timeline: [
      {
        at: detail.at,
        status: 'CONFIRMED',
        sos: 'NONE',
        event: 'PileupForming',
      },
    ],
    created: detail.at,
    updated: detail.at,
    ttl: computeIncidentTtlSeconds(detail.at),
  };
}

export function applyCrashConfirmed(
  existing: IncidentRecord,
  detail: DomainEventDetail<'CrashConfirmed'>,
): IncidentRecord | null {
  if (existing.status === 'CANCELLED' || existing.status === 'RESOLVED') return null;
  const nextSos = detail.reason === 'SOS_HELP' ? 'HELP' : existing.sos;
  if (existing.status === 'CONFIRMED' && existing.sos === nextSos) return null;
  const nextUpdated = Math.max(existing.updated, detail.at);
  return {
    ...existing,
    status: 'CONFIRMED',
    sos: nextSos,
    updated: nextUpdated,
    ttl: computeIncidentTtlSeconds(nextUpdated),
    timeline: [
      ...existing.timeline,
      {
        at: detail.at,
        status: 'CONFIRMED',
        sos: nextSos,
        event: 'CrashConfirmed',
        reason: detail.reason,
      },
    ],
  };
}

export function applyCrashCancelled(
  existing: IncidentRecord,
  detail: DomainEventDetail<'CrashCancelled'>,
): IncidentRecord | null {
  if (existing.status === 'CANCELLED' || existing.status === 'RESOLVED') return null;
  const nextUpdated = Math.max(existing.updated, detail.at);
  return {
    ...existing,
    status: 'CANCELLED',
    sos: 'OK',
    updated: nextUpdated,
    ttl: computeIncidentTtlSeconds(nextUpdated),
    timeline: [
      ...existing.timeline,
      {
        at: detail.at,
        status: 'CANCELLED',
        sos: 'OK',
        event: 'CrashCancelled',
      },
    ],
  };
}

export function applyClusterEnded(
  existing: IncidentRecord,
  detail: DomainEventDetail<'ClusterEnded'>,
): IncidentRecord | null {
  if (existing.status !== 'UNCONFIRMED' && existing.status !== 'CONFIRMED') return null;
  const nextUpdated = Math.max(existing.updated, detail.at);
  return {
    ...existing,
    status: 'RESOLVED',
    updated: nextUpdated,
    ttl: computeIncidentTtlSeconds(nextUpdated),
    timeline: [
      ...existing.timeline,
      {
        at: detail.at,
        status: 'RESOLVED',
        sos: existing.sos,
        event: 'ClusterEnded',
        reason: detail.reason,
      },
    ],
  };
}

export function toIncidentChange(record: IncidentRecord): IncidentChange {
  return IncidentChange.parse({
    v: 1,
    id: record.id,
    kind: record.kind,
    status: record.status,
    pos: record.pos,
    roadName: record.roadName,
    dir: record.dir,
    clusterId: record.clusterId,
    members: record.members,
    qlen: record.qlen,
    sos: record.sos,
    updated: record.updated,
  });
}

export function compareIncidentsForConsole(a: IncidentRecord, b: IncidentRecord): number {
  const levelRank = (kind: IncidentRecord['kind']): number => (kind === 'CRASH' ? 0 : 1);
  const byLevel = levelRank(a.kind) - levelRank(b.kind);
  if (byLevel !== 0) return byLevel;
  const byTime = b.updated - a.updated;
  if (byTime !== 0) return byTime;
  return a.id.localeCompare(b.id);
}

export interface ProcessDomainEventResult {
  readonly eventType: DomainEventName;
  readonly clusterId: ClusterId;
  readonly home: Gh5;
  readonly published: readonly IncidentChange[];
}

export interface ClusterSize {
  readonly members: number;
  readonly qlen: number;
}

export interface ClusterSizeReader {
  readSize(home: Gh5, clusterId: ClusterId): Promise<ClusterSize | null>;
}

interface PublishDeps {
  readonly stage: StageName;
  readonly repo: IncidentRepository;
  readonly publisher: IncidentPublisher;
  readonly clusters?: ClusterSizeReader;
}

async function withClusterSize(record: IncidentRecord, deps: PublishDeps): Promise<IncidentRecord> {
  if (deps.clusters === undefined) return record;
  const size = await deps.clusters.readSize(record.home, record.clusterId);
  if (size === null) return record;
  return { ...record, members: size.members, qlen: size.qlen };
}

async function refreshClusterSize(
  id: IncidentId,
  home: Gh5,
  clusterId: ClusterId,
  at: number,
  deps: PublishDeps,
): Promise<IncidentChange | null> {
  if (deps.clusters === undefined) return null;
  const size = await deps.clusters.readSize(home, clusterId);
  if (size === null) return null;
  return updateIncidentWithRetry(
    id,
    (current) => {
      if (current.members === size.members && current.qlen === size.qlen) return null;
      const nextUpdated = Math.max(current.updated, at);
      return {
        ...current,
        members: size.members,
        qlen: size.qlen,
        updated: nextUpdated,
        ttl: computeIncidentTtlSeconds(nextUpdated),
      };
    },
    deps,
  );
}

async function publishPending(record: IncidentRecord, deps: PublishDeps): Promise<IncidentChange> {
  const change = toIncidentChange(record);
  await deps.publisher.publish(deps.stage, change);
  await deps.repo.markPublished(record.id, record);
  return change;
}

async function createIncidentAndPublish(
  record: IncidentRecord,
  deps: PublishDeps,
): Promise<IncidentChange[]> {
  const pending: IncidentRecord = { ...record, publishPending: true };
  const outcome = await deps.repo.createIfAbsent(pending);
  const current = outcome === 'created' ? pending : await deps.repo.getById(record.id);
  const published = current?.publishPending ? [await publishPending(current, deps)] : [];
  const ended = await deps.repo.getClusterEnded(record.clusterId);
  if (ended === null) return published;
  const resolved = await updateIncidentWithRetry(
    record.id,
    (existing) =>
      applyClusterEnded(existing, {
        v: 1,
        clusterId: ended.clusterId,
        home: ended.home,
        at: ended.at,
        reason: ended.reason,
      }),
    deps,
  );
  return resolved ? [...published, resolved] : published;
}

async function updateIncidentWithRetry(
  id: IncidentId,
  transition: (current: IncidentRecord) => IncidentRecord | null,
  deps: PublishDeps,
): Promise<IncidentChange | null> {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const current = await deps.repo.getById(id);
    if (current === null) {
      throw new IncidentNotFoundForTransitionError(id);
    }
    const next = transition(current);
    if (next === null) return current.publishPending ? publishPending(current, deps) : null;
    const pending: IncidentRecord = { ...next, publishPending: true };
    const updated = await deps.repo.updateConditional(pending, {
      status: current.status,
      sos: current.sos,
      updated: current.updated,
    });
    if (updated) {
      return publishPending(pending, deps);
    }
  }
  throw new Error(`incident ${id} lost a concurrent update`);
}

export async function processDomainEvent(
  rawEvent: unknown,
  deps: PublishDeps,
): Promise<ProcessDomainEventResult> {
  const event = HazardDomainEvent.parse(rawEvent);
  const { clusterId, home } = event.detail;

  switch (event['detail-type']) {
    case 'ClusterOpened':
      return { eventType: 'ClusterOpened', clusterId, home, published: [] };

    case 'CrashReported': {
      const published = await createIncidentAndPublish(
        await withClusterSize(buildCrashReportedIncident(event.detail), deps),
        deps,
      );
      return { eventType: 'CrashReported', clusterId, home, published };
    }

    case 'PileupForming': {
      const published = await createIncidentAndPublish(
        buildPileupFormingIncident(event.detail),
        deps,
      );
      return { eventType: 'PileupForming', clusterId, home, published };
    }

    case 'CrashConfirmed': {
      const detail = event.detail;
      const change = await updateIncidentWithRetry(
        crashIncidentId(detail.hz),
        (current) => applyCrashConfirmed(current, detail),
        deps,
      );
      const sized = await refreshClusterSize(
        crashIncidentId(detail.hz),
        home,
        clusterId,
        detail.at,
        deps,
      );
      return {
        eventType: 'CrashConfirmed',
        clusterId,
        home,
        published: [change, sized].filter((item): item is IncidentChange => item !== null),
      };
    }

    case 'CrashCancelled': {
      const detail = event.detail;
      const change = await updateIncidentWithRetry(
        crashIncidentId(detail.hz),
        (current) => applyCrashCancelled(current, detail),
        deps,
      );
      return {
        eventType: 'CrashCancelled',
        clusterId,
        home,
        published: change ? [change] : [],
      };
    }

    case 'ClusterEnded': {
      const detail = event.detail;
      await deps.repo.markClusterEnded({
        clusterId: detail.clusterId,
        home: detail.home,
        at: detail.at,
        reason: detail.reason,
      });
      const linked = await deps.repo.listByCluster(detail.clusterId);
      const published: IncidentChange[] = [];
      for (const item of linked) {
        if (!item.publishPending && item.status !== 'UNCONFIRMED' && item.status !== 'CONFIRMED')
          continue;
        const change = await updateIncidentWithRetry(
          item.id,
          (current) => applyClusterEnded(current, detail),
          deps,
        );
        if (change) published.push(change);
      }
      return { eventType: 'ClusterEnded', clusterId, home, published };
    }

    default: {
      const _exhaustive: never = event;
      return _exhaustive;
    }
  }
}
