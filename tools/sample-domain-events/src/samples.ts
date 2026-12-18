import {
  HAZARD_EVENT_SOURCE,
  parseDomainEventDetail,
  toPutEventsEntry,
  type DomainEventDetail,
  type DomainEventName,
  type DomainPutEventsEntry,
} from '@kohra/core/contracts';

export interface Sample<N extends DomainEventName = DomainEventName> {
  name: N;
  detail: DomainEventDetail<N>;
}

const CRASH_HZ = '01JFXA0000CRASH0000000000A';
const CANCELLED_HZ = '01JFXA0000CANCE0000000000B';

/**
 * One story for the Incident Service (TD 10.6): a crash cluster opens in fog, the crash is
 * reported and confirmed, a pileup forms behind it, and the cluster ends; plus a crash that
 * the driver cancels with "I'm OK". Every detail is parsed with its contract schema.
 */
export function buildSamples(now: number): Sample[] {
  const crashCluster = `C-${CRASH_HZ}`;
  const cancelCluster = `C-${CANCELLED_HZ}`;
  const home = 'tsyz8';
  const head = { lat: 28.07121, lon: 77.03452 };
  const road = 'Delhi-Mumbai Expressway';
  const raw: { name: DomainEventName; detail: unknown }[] = [
    {
      name: 'ClusterOpened',
      detail: {
        v: 1,
        clusterId: crashCluster,
        home,
        at: now,
        kind: 'CRASH',
        lvl: 'RED_PLUS',
        pos: head,
        road: { way: 123456789, dir: 1, layer: 0, cls: 'motorway', name: road },
        fog: true,
      },
    },
    {
      name: 'CrashReported',
      detail: {
        v: 1,
        clusterId: crashCluster,
        home,
        at: now + 1000,
        hz: CRASH_HZ,
        pos: head,
        roadName: road,
        hdg: 184,
      },
    },
    {
      name: 'CrashConfirmed',
      detail: {
        v: 1,
        clusterId: crashCluster,
        home,
        at: now + 16_000,
        hz: CRASH_HZ,
        reason: 'SOS_HELP',
      },
    },
    {
      name: 'PileupForming',
      detail: {
        v: 1,
        clusterId: crashCluster,
        home,
        at: now + 60_000,
        pos: head,
        roadName: road,
        hdg: 184,
        members: 3,
        qlen: 320,
      },
    },
    {
      name: 'ClusterEnded',
      detail: { v: 1, clusterId: crashCluster, home, at: now + 1_800_000, reason: 'EXPIRED' },
    },
    {
      name: 'CrashReported',
      detail: {
        v: 1,
        clusterId: cancelCluster,
        home,
        at: now + 2000,
        hz: CANCELLED_HZ,
        pos: head,
        roadName: null,
        hdg: 4,
      },
    },
    {
      name: 'CrashCancelled',
      detail: { v: 1, clusterId: cancelCluster, home, at: now + 9000, hz: CANCELLED_HZ },
    },
  ];
  return raw.map(({ name, detail }) => ({ name, detail: parseDomainEventDetail(name, detail) }));
}

/** Entries for `aws events put-events --entries file://...` (at most 10 per call). */
export function toPutEvents(stage: string, samples: readonly Sample[]): DomainPutEventsEntry[] {
  return samples.map(({ name, detail }) => toPutEventsEntry(stage, name, detail));
}

/** The event an EventBridge rule hands to a Lambda target, for unit tests of the Incident Service. */
export function toLambdaEvents(samples: readonly Sample[], region = 'ap-south-1'): unknown[] {
  return samples.map(({ name, detail }, i) => ({
    version: '0',
    id: `sample-${i}`,
    'detail-type': name,
    source: HAZARD_EVENT_SOURCE,
    account: '000000000000',
    time: new Date(detail.at).toISOString(),
    region,
    resources: [],
    detail,
  }));
}
