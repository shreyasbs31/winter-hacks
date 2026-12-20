import {
  DomainClusterEnded,
  DomainClusterOpened,
  DomainCrashCancelled,
  DomainCrashConfirmed,
  DomainCrashReported,
  DomainPileupForming,
  config,
  toPutEventsEntry,
  type DomainEventName,
  type DomainPutEventsEntry,
  type EventWithDid,
} from '@kohra/core/contracts';
import { publishable, type Cluster, type Clusters } from '@kohra/core/cluster';
import type { Accepted } from './types';

/** TD 10.6: a second device in a cluster that already holds a crash confirms that crash. */
const CRASH_CONFIRM_DEVICES = 2;

interface Built {
  readonly name: DomainEventName;
  readonly detail: unknown;
}

function crashHzs(cluster: Cluster): string[] {
  return Object.values(cluster.members).flatMap((member) =>
    member.role === 'BEACON' && member.kind === 'CRASH' ? [member.hz] : [],
  );
}

function sosOf(cluster: Cluster | undefined, hz: string): string | undefined {
  if (cluster === undefined) return undefined;
  const member = Object.values(cluster.members).find(
    (item) => item.role === 'BEACON' && item.hz === hz,
  );
  return member?.sos;
}

/** Live beacons and queue members. A team marker is not a device (TD 10.6). */
function deviceCount(cluster: Cluster, now: number): number {
  return Object.values(cluster.members).filter(
    (member) => member.role !== 'TEAM' && now <= member.expires,
  ).length;
}

function crashEvent(applied: readonly Accepted[], hz: string): EventWithDid | undefined {
  for (const accepted of applied) {
    if (accepted.kind === 'phone' && accepted.event.type === 'CRASH' && accepted.event.hz === hz) {
      return accepted.event;
    }
  }
  return undefined;
}

function touches(cluster: Cluster, accepted: Accepted): boolean {
  if (accepted.kind === 'ack') {
    return accepted.ack.ref === cluster.id || cluster.hzs.includes(accepted.ack.ref);
  }
  if (accepted.kind === 'team') {
    return (
      cluster.members[accepted.event.id] !== undefined || cluster.hzs.includes(accepted.event.id)
    );
  }
  const event = accepted.event;
  if (event.hz !== null && cluster.hzs.includes(event.hz)) return true;
  if (cluster.members[event.did] !== undefined) return true;
  if (event.ref === cluster.id) return true;
  return event.ref !== null && cluster.hzs.includes(event.ref);
}

/** Heading is not stored on a member (TD 7). PileupForming takes it from an event in this batch. */
function hdgFor(cluster: Cluster, applied: readonly Accepted[]): number | null {
  let best: number | null = null;
  let bestT = -1;
  for (const accepted of applied) {
    if (accepted.kind !== 'phone' || !touches(cluster, accepted)) continue;
    if (accepted.event.t >= bestT) {
      best = accepted.event.hdg;
      bestT = accepted.event.t;
    }
  }
  return best;
}

/**
 * Domain events for one tile (TD 10.6, Q49). ClusterOpened fires once, when the cluster first
 * becomes publishable. A roadless crash still emits CrashReported, and still ends. `sent` is the
 * once-only set stored on the cluster item (Q24), keyed per hazard where the incident key is `I-{hz}`.
 */
export function domainChanges(args: {
  readonly home: string;
  readonly now: number;
  readonly before: Clusters;
  readonly after: Clusters;
  readonly applied: readonly Accepted[];
  readonly sentById: Readonly<Record<string, readonly string[]>>;
}): {
  readonly notices: readonly Built[];
  readonly sentById: Readonly<Record<string, readonly string[]>>;
} {
  const sentById: Record<string, readonly string[]> = { ...args.sentById };
  const notices: Built[] = [];
  const ids = Object.keys(args.after).sort();
  for (const id of ids) {
    const after = args.after[id];
    if (after === undefined) continue;
    const before = args.before[id];
    const sent = new Set(sentById[id] ?? []);
    const add = (token: string, notice: Built): void => {
      sent.add(token);
      notices.push(notice);
    };
    const base = { v: 1 as const, clusterId: id, home: args.home };

    if (
      publishable(after) &&
      !(before !== undefined && publishable(before)) &&
      !sent.has('OPENED')
    ) {
      add('OPENED', {
        name: 'ClusterOpened',
        detail: {
          ...base,
          at: args.now,
          kind: after.kind,
          lvl: after.lvl,
          pos: { lat: after.head.lat, lon: after.head.lon },
          road: {
            way: after.road.way,
            dir: after.road.dir,
            layer: after.road.layer,
            cls: after.road.cls,
            name: after.road.name,
          },
          fog: after.fog,
        },
      });
    }

    if (
      (after.state === 'CLEARED' || after.state === 'EXPIRED') &&
      (before === undefined || before.state === 'ACTIVE') &&
      !sent.has('ENDED')
    ) {
      add('ENDED', {
        name: 'ClusterEnded',
        detail: { ...base, at: args.now, reason: after.state },
      });
    }

    for (const hz of crashHzs(after)) {
      const reported = `CRASH_REPORTED:${hz}`;
      const wasCrash = before !== undefined && crashHzs(before).includes(hz);
      if (!wasCrash && !sent.has(reported)) {
        const event = crashEvent(args.applied, hz);
        const member = Object.values(after.members).find(
          (item) => item.role === 'BEACON' && item.hz === hz,
        );
        if (event !== undefined && member !== undefined) {
          add(reported, {
            name: 'CrashReported',
            detail: {
              ...base,
              at: event.t,
              hz,
              pos: { lat: member.lat, lon: member.lon },
              roadName: after.road?.name ?? event.road?.name ?? null,
              hdg: event.hdg,
            },
          });
        }
      }

      const confirmed = `CRASH_CONFIRMED:${hz}`;
      const beforeSos = sosOf(before, hz);
      const afterSos = sosOf(after, hz);
      const beforeDevices = before === undefined ? 0 : deviceCount(before, args.now);
      const afterDevices = deviceCount(after, args.now);
      if (!sent.has(confirmed)) {
        if (afterSos === 'HELP' && beforeSos !== 'HELP') {
          add(confirmed, {
            name: 'CrashConfirmed',
            detail: { ...base, at: args.now, hz, reason: 'SOS_HELP' },
          });
        } else if (
          afterDevices >= CRASH_CONFIRM_DEVICES &&
          afterSos !== 'OK' &&
          (beforeDevices < CRASH_CONFIRM_DEVICES || !wasCrash)
        ) {
          add(confirmed, {
            name: 'CrashConfirmed',
            detail: { ...base, at: args.now, hz, reason: 'SECOND_DEVICE' },
          });
        }
      }

      const cancelled = `CRASH_CANCELLED:${hz}`;
      if (afterSos === 'OK' && beforeSos !== 'OK' && !sent.has(cancelled)) {
        add(cancelled, {
          name: 'CrashCancelled',
          detail: { ...base, at: args.now, hz },
        });
      }
    }

    if (after.fog && publishable(after) && !sent.has('PILEUP')) {
      const sized =
        deviceCount(after, args.now) >= config.inc.pileupDevices ||
        after.qlen >= config.inc.pileupQueueM;
      if (sized) {
        const hdg = hdgFor(after, args.applied);
        if (hdg !== null) {
          add('PILEUP', {
            name: 'PileupForming',
            detail: {
              ...base,
              at: args.now,
              pos: { lat: after.head.lat, lon: after.head.lon },
              roadName: after.road.name,
              hdg,
              members: deviceCount(after, args.now),
              qlen: after.qlen,
            },
          });
        }
      }
    }

    sentById[id] = [...sent].sort();
  }
  return { notices, sentById };
}

/** Schema-check each notice and drop the payload from any error text (TD 17.2). */
export function domainEntries(
  stage: string,
  notices: readonly Built[],
): readonly DomainPutEventsEntry[] {
  return notices.map((notice) => {
    try {
      switch (notice.name) {
        case 'ClusterOpened':
          return toPutEventsEntry(stage, notice.name, DomainClusterOpened.parse(notice.detail));
        case 'ClusterEnded':
          return toPutEventsEntry(stage, notice.name, DomainClusterEnded.parse(notice.detail));
        case 'CrashReported':
          return toPutEventsEntry(stage, notice.name, DomainCrashReported.parse(notice.detail));
        case 'CrashConfirmed':
          return toPutEventsEntry(stage, notice.name, DomainCrashConfirmed.parse(notice.detail));
        case 'CrashCancelled':
          return toPutEventsEntry(stage, notice.name, DomainCrashCancelled.parse(notice.detail));
        case 'PileupForming':
          return toPutEventsEntry(stage, notice.name, DomainPileupForming.parse(notice.detail));
      }
    } catch {
      throw new Error(`${notice.name} failed schema`);
    }
  });
}
