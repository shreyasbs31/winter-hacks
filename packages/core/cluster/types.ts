import type {
  AlertLevel,
  ClusterKind,
  ClusterState,
  Event,
  EventRef,
  IncidentSos,
  ResponderEvent,
  RoadClass,
  RoadDir,
  RoadPoint,
} from '../contracts';

/** Where a member stands: the matched road and metres along it in the direction of travel. */
export interface MemberRoad {
  readonly way: number;
  readonly dir: RoadDir;
  readonly layer: number;
  readonly s: number;
}

export type MemberSos = Exclude<IncidentSos, 'PROMPTED'>;

interface MemberBase {
  readonly gradual: boolean;
  /** Null only for a CRASH reported without a matched road (TD 5). */
  readonly road: MemberRoad | null;
  readonly lat: number;
  readonly lon: number;
  /** m/s */
  readonly spd: number;
  /** Epoch ms: `t` of the newest event applied to this member. */
  readonly last: number;
  /** Epoch ms: this member's own expiry (TD 10.3). */
  readonly expires: number;
  /** The crash driver's answer; NONE on every other member (TD 10.2). */
  readonly sos: MemberSos;
}

/** A device's own hazard, keyed by device id (TD 10.2). */
export interface BeaconMember extends MemberBase {
  readonly role: 'BEACON';
  readonly hz: string;
  readonly seq: number;
  readonly kind: 'HARD_BRAKE' | 'STOPPED' | 'CRASH';
}

/** An emergency-team marker, keyed by marker id; `hz` holds that id (TD 10.2). */
export interface TeamMember extends MemberBase {
  readonly role: 'TEAM';
  readonly hz: string;
  readonly seq: null;
  readonly kind: 'TEAM';
}

/** A queued vehicle, keyed by device id (TD 10.2). */
export interface QueueMember extends MemberBase {
  readonly role: 'QUEUE';
  readonly hz: null;
  readonly seq: null;
  readonly kind: null;
}

/** TD 7 `members` entry. */
export type Member = BeaconMember | TeamMember | QueueMember;

/** The road of the member that opened the cluster. */
export interface ClusterRoad {
  readonly way: number;
  readonly dir: RoadDir;
  readonly layer: number;
  readonly cls: RoadClass;
  readonly name: string | null;
}

/**
 * One cluster (TD 7, TD 10.3). `lvl`, `kind`, `head`, `tail` and `qlen` are set by `settle`;
 * a cluster that has never been settled has no level. Cleared and expired clusters keep their
 * last level and position.
 */
export interface Cluster {
  readonly id: string;
  readonly state: ClusterState;
  readonly road: ClusterRoad | null;
  readonly members: Readonly<Record<string, Member>>;
  /**
   * Every hazard and marker id that has joined, sorted. One listed but no longer held has ended
   * (resumed, removed, or replaced by its device's newer hazard).
   */
  readonly hzs: readonly string[];
  /** Hashed device ids of warned followers, sorted (TD 10.2). */
  readonly warnedBy: readonly string[];
  readonly fog: boolean;
  readonly since: number;
  /** Newest applied member event, or the moment the cluster cleared or expired. */
  readonly updated: number;
  /** The latest member expiry (TD 10.3). */
  readonly expires: number;
  readonly lvl: AlertLevel | null;
  readonly kind: ClusterKind | null;
  readonly head: RoadPoint | null;
  readonly tail: RoadPoint | null;
  /** Metres from head to tail. */
  readonly qlen: number;
}

/** A cluster with everything a TileState entry needs (TD 5): road, head, tail, level and kind. */
export type PublishableCluster = Cluster & {
  readonly road: ClusterRoad;
  readonly head: RoadPoint;
  readonly tail: RoadPoint;
  readonly lvl: AlertLevel;
  readonly kind: ClusterKind;
};

/** The clusters of one home tile, by id. */
export type Clusters = Readonly<Record<string, Cluster>>;

/** A stream record: the stream and state rules add `did` from `clientid()` (TD 5). */
export type StreamEvent = Event & { readonly did: string };

/** An Ack after the Hazard Service has hashed its device id (TD 10.2, Q19). */
export interface ClusterAck {
  readonly type: 'ACK';
  readonly ref: EventRef;
  readonly warnedId: string;
}

export type ClusterInput = StreamEvent | ResponderEvent | ClusterAck;
