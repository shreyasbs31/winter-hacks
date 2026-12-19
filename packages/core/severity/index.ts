import { AlertLevel, config, type ClusterKind } from '../contracts';
import { kmhToMs } from '../physics';

/** What a single hazard or team marker can be; SLOW belongs only to a place (TD 10.3). */
export type BeaconKind = Exclude<ClusterKind, 'SLOW'>;

export interface SeverityBeacon {
  readonly kind: BeaconKind;
  readonly gradual: boolean;
}

/** A beacon or team marker of a place. */
export interface PlaceBeacon extends SeverityBeacon {
  /**
   * One key per device, for the distinct-device count: the device id in the Hazard Service, the
   * marker id for TEAM. The phone never sees device ids and uses the hazard id; a device has one
   * live hazard per place, so the count is the same.
   */
  readonly device: string;
  /** Epoch ms after which this beacon is no longer live. */
  readonly expires: number;
}

export interface PlaceQueueMember {
  readonly device: string;
  /** m/s */
  readonly spd: number;
  /** Epoch ms after which this member is no longer heard (`ttl.queueMemberS` after its update). */
  readonly expires: number;
}

/** Everything `levelOf` needs about a place, on the phone and in the Hazard Service. */
export interface SeverityPlace {
  readonly beacons: readonly PlaceBeacon[];
  readonly queue: readonly PlaceQueueMember[];
}

export interface PlaceLevel {
  readonly lvl: AlertLevel;
  readonly kind: ClusterKind;
}

/** TD 10.3: the kind of a place is the first of these among its live beacons. */
const KIND_PRIORITY: readonly BeaconKind[] = ['CRASH', 'TEAM', 'STOPPED', 'HARD_BRAKE'];

const rank = (lvl: AlertLevel): number => AlertLevel.options.indexOf(lvl);

function beaconLevel(b: SeverityBeacon): AlertLevel {
  switch (b.kind) {
    case 'HARD_BRAKE':
      return 'AMBER';
    case 'STOPPED':
      return b.gradual ? 'AMBER' : 'RED';
    case 'CRASH':
    case 'TEAM':
      return 'RED_PLUS';
  }
}

function placeLevel(place: SeverityPlace, now: number): PlaceLevel | null {
  const live = place.beacons.filter((b) => now <= b.expires);
  const queue = place.queue.filter((q) => now <= q.expires);
  if (live.length === 0) {
    const slowMs = kmhToMs(config.queue.speedKmh);
    return queue.some((q) => q.spd < slowMs) ? { lvl: 'AMBER', kind: 'SLOW' } : null;
  }
  let lvl: AlertLevel = 'AMBER';
  for (const b of live) {
    const l = beaconLevel(b);
    if (rank(l) > rank(lvl)) lvl = l;
  }
  const devices = new Set([...live.map((b) => b.device), ...queue.map((q) => q.device)]);
  if (lvl === 'AMBER' && devices.size >= 2 && live.some((b) => b.kind === 'STOPPED' && b.gradual)) {
    lvl = 'RED';
  }
  const kind = KIND_PRIORITY.find((k) => live.some((b) => b.kind === k)) ?? 'HARD_BRAKE';
  return { lvl, kind };
}

/**
 * The one severity rule (PRD 6.4, TD 10.3), shared by the phone and the Hazard Service.
 * For a place, `now` is epoch ms; null means no level: the place clears.
 */
export function levelOf(beacon: SeverityBeacon): AlertLevel;
export function levelOf(place: SeverityPlace, now: number): PlaceLevel | null;
export function levelOf(
  input: SeverityBeacon | SeverityPlace,
  now?: number,
): AlertLevel | PlaceLevel | null {
  if ('kind' in input) return beaconLevel(input);
  if (now === undefined) throw new Error('levelOf(place) needs the clock');
  return placeLevel(input, now);
}
