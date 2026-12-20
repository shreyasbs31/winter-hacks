import { z } from 'zod';
import {
  AlertLevel,
  ClusterId,
  ClusterKind,
  ClusterState,
  Gh5,
  Hz,
  RoadClass,
  RoadDir,
} from '@kohra/core/contracts';
import type { Cluster } from '@kohra/core/cluster';
import { clusterTtlEpochS, expiryKey } from './clock';
import type { DeviceState, RecentHz, StoredCluster, TileMeta } from './types';

const MemberRoad = z.strictObject({
  way: z.number().int(),
  dir: RoadDir,
  layer: z.number().int(),
  s: z.number(),
});

const MemberSos = z.enum(['NONE', 'HELP', 'OK']);

const memberBase = {
  gradual: z.boolean(),
  road: MemberRoad.nullable(),
  lat: z.number(),
  lon: z.number(),
  spd: z.number().nonnegative(),
  last: z.number(),
  expires: z.number(),
  sos: MemberSos,
};

const MemberItem = z.discriminatedUnion('role', [
  z.strictObject({
    ...memberBase,
    role: z.literal('BEACON'),
    hz: Hz,
    seq: z.number().int().nonnegative(),
    kind: z.enum(['HARD_BRAKE', 'STOPPED', 'CRASH']),
  }),
  z.strictObject({
    ...memberBase,
    role: z.literal('TEAM'),
    hz: Hz,
    seq: z.null(),
    kind: z.literal('TEAM'),
  }),
  z.strictObject({
    ...memberBase,
    role: z.literal('QUEUE'),
    hz: z.null(),
    seq: z.null(),
    kind: z.null(),
  }),
]);

const ClusterRoadItem = z.strictObject({
  way: z.number().int(),
  dir: RoadDir,
  layer: z.number().int(),
  cls: RoadClass,
  name: z.string().nullable(),
});

const RoadPointItem = z.strictObject({
  lat: z.number(),
  lon: z.number(),
  way: z.number().int(),
  dir: RoadDir,
  layer: z.number().int(),
  s: z.number(),
});

const ClusterBody = z.strictObject({
  state: ClusterState,
  road: ClusterRoadItem.nullable(),
  members: z.record(z.string(), MemberItem),
  hzs: z.array(Hz),
  warnedBy: z.array(z.string()),
  fog: z.boolean(),
  since: z.number(),
  updated: z.number(),
  expires: z.number(),
  lvl: AlertLevel.nullable(),
  kind: ClusterKind.nullable(),
  head: RoadPointItem.nullable(),
  tail: RoadPointItem.nullable(),
  qlen: z.number().nonnegative(),
  ver: z.number().int().positive(),
  sent: z.array(z.string()),
});

export function tilePk(home: string): string {
  return `TILE#${Gh5.parse(home)}`;
}

export function clusterSk(id: string): string {
  return `CL#${ClusterId.parse(id)}`;
}

export function devicePk(did: string): string {
  return `DEV#${did}`;
}

export const META_SK = 'META';

function fail(what: string): never {
  throw new Error(`${what} failed schema`);
}

/** Dynamo item for one cluster. `sent` stays here and never enters TileState (Q24). */
export function clusterItem(home: string, stored: StoredCluster): Record<string, unknown> {
  const c = stored.cluster;
  return {
    PK: tilePk(home),
    SK: clusterSk(c.id),
    ver: stored.ver,
    state: c.state,
    road: c.road,
    members: c.members,
    hzs: c.hzs,
    warnedBy: c.warnedBy,
    fog: c.fog,
    since: c.since,
    updated: c.updated,
    expires: c.expires,
    lvl: c.lvl,
    kind: c.kind,
    head: c.head,
    tail: c.tail,
    qlen: c.qlen,
    sent: stored.sent,
    exp: expiryKey(c.expires),
    expSk: `${home}#${c.id}`,
    ttl: clusterTtlEpochS(c.expires),
  };
}

export function readCluster(item: Record<string, unknown>): StoredCluster {
  const sk = item.SK;
  if (typeof sk !== 'string' || !sk.startsWith('CL#')) fail('cluster item');
  let id: string;
  try {
    id = ClusterId.parse(sk.slice(3));
  } catch {
    fail('cluster item');
  }
  const parsed = ClusterBody.safeParse({
    state: item.state,
    road: item.road ?? null,
    members: item.members ?? {},
    hzs: item.hzs ?? [],
    warnedBy: item.warnedBy ?? [],
    fog: item.fog,
    since: item.since,
    updated: item.updated,
    expires: item.expires,
    lvl: item.lvl ?? null,
    kind: item.kind ?? null,
    head: item.head ?? null,
    tail: item.tail ?? null,
    qlen: item.qlen,
    ver: item.ver,
    sent: item.sent ?? [],
  });
  if (!parsed.success) fail(`cluster ${id}`);
  const body = parsed.data;
  const cluster: Cluster = {
    id,
    state: body.state,
    road: body.road,
    members: body.members,
    hzs: body.hzs,
    warnedBy: body.warnedBy,
    fog: body.fog,
    since: body.since,
    updated: body.updated,
    expires: body.expires,
    lvl: body.lvl,
    kind: body.kind,
    head: body.head,
    tail: body.tail,
    qlen: body.qlen,
  };
  return { ver: body.ver, sent: [...body.sent].sort(), cluster };
}

export function metaItem(home: string, meta: TileMeta): Record<string, unknown> {
  return {
    PK: tilePk(home),
    SK: META_SK,
    seq: meta.seq,
    lastPublishedAt: meta.lastPublishedAt,
    published: meta.published,
  };
}

export function readMeta(item: Record<string, unknown>): TileMeta {
  const seq = item.seq;
  const last = item.lastPublishedAt;
  const published = item.published;
  if (typeof seq !== 'number' || !Number.isInteger(seq) || seq < 0) fail('tile meta');
  if (last !== null && typeof last !== 'number') fail('tile meta');
  if (published !== null && typeof published !== 'string') fail('tile meta');
  return { seq, lastPublishedAt: last, stored: true, published };
}

const RecentItem = z.strictObject({ hz: Hz, t: z.number() });

export function deviceItem(
  did: string,
  state: DeviceState,
  ttlEpochS: number,
): Record<string, unknown> {
  return { PK: devicePk(did), recentHz: state.recentHz, ver: state.ver, ttl: ttlEpochS };
}

export function readDevice(item: Record<string, unknown>): DeviceState {
  const parsed = z.array(RecentItem).safeParse(item.recentHz ?? []);
  if (!parsed.success) fail('device item');
  const recentHz: RecentHz[] = parsed.data;
  const ver =
    typeof item.ver === 'number' && Number.isInteger(item.ver) && item.ver >= 0 ? item.ver : 0;
  return { recentHz, ver };
}
