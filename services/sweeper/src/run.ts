import { publishable, type Cluster } from '@kohra/core/cluster';
import { AlertLevel, config } from '@kohra/core/contracts';
import { expiryKey, retainedGapMs } from '@kohra/hazard/clock';
import { ConflictError } from '@kohra/hazard/errors';
import { emitMetrics, logHazard } from '@kohra/hazard/metrics';
import type { MetricPoint, PlannedPublish } from '@kohra/hazard/types';
import { foldTile, type TileFold } from './fold';
import type { SweeperPorts } from './ports';

const MS_PER_S = 1000;
/** One minute, subtracted from the timestamp before `expiryKey` formats it (Q34). */
const MINUTE_MS = 60 * MS_PER_S;

export interface SweeperEnv {
  readonly stage: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

/** IoT publish throttled (TD 10.7). The name is the SDK error; 429 is the same limit. */
export function throttled(err: unknown): boolean {
  if (!isRecord(err)) return false;
  if (err.name === 'ThrottlingException' || err.name === 'LimitExceededException') return true;
  const meta = err.$metadata;
  return isRecord(meta) && meta.httpStatusCode === 429;
}

function expiryBuckets(now: number): readonly [string, string] {
  return [expiryKey(now), expiryKey(now - MINUTE_MS)];
}

function liveDevices(cluster: Cluster, now: number): number {
  return Object.values(cluster.members).filter(
    (member) => member.role !== 'TEAM' && now <= member.expires,
  ).length;
}

function forming(cluster: Cluster, now: number): boolean {
  return (
    cluster.fog &&
    (liveDevices(cluster, now) >= config.inc.pileupDevices ||
      cluster.qlen >= config.inc.pileupQueueM)
  );
}

/** Gauges for tiles this invocation loaded. An empty map is zeros, not a guess (Q51). */
export function gauges(
  seen: ReadonlyMap<string, { readonly clusters: readonly Cluster[]; readonly now: number }>,
): MetricPoint[] {
  const active = new Map<string, number>();
  const pileups = new Map<string, number>();
  for (const lvl of AlertLevel.options) {
    active.set(lvl, 0);
    pileups.set(lvl, 0);
  }
  for (const { clusters, now } of seen.values()) {
    for (const cluster of clusters) {
      if (cluster.state !== 'ACTIVE' || !publishable(cluster) || cluster.lvl === null) continue;
      active.set(cluster.lvl, (active.get(cluster.lvl) ?? 0) + 1);
      if (forming(cluster, now)) pileups.set(cluster.lvl, (pileups.get(cluster.lvl) ?? 0) + 1);
    }
  }
  return AlertLevel.options.flatMap((lvl) => [
    { name: 'ClustersActive' as const, value: active.get(lvl) ?? 0, dimensions: { lvl } },
    { name: 'PileupsForming' as const, value: pileups.get(lvl) ?? 0, dimensions: { lvl } },
  ]);
}

/** Retained publish, then one retry after the per-tile gap. A second failure is returned (TD 10.7). */
async function publishRetained(ports: SweeperPorts, message: PlannedPublish): Promise<void> {
  try {
    await ports.publish(message);
  } catch (err) {
    if (!throttled(err)) throw err;
    await ports.sleep(retainedGapMs());
    await ports.publish(message);
  }
}

async function execute(tile: TileFold, ports: SweeperPorts): Promise<void> {
  if (tile.domain.length > 0) await ports.putDomain(tile.domain);
  for (const put of tile.clusterPuts) await ports.putCluster(tile.home, put.stored, put.oldVer);
  if (tile.state !== null && tile.meta !== null) {
    if (tile.delayMs > 0) await ports.sleep(tile.delayMs);
    await publishRetained(ports, tile.state);
    for (const change of tile.changes) await ports.publish(change);
    await ports.putMeta(
      tile.home,
      { ...tile.meta.next, lastPublishedAt: ports.now() },
      tile.meta.previous,
    );
  } else {
    for (const change of tile.changes) await ports.publish(change);
  }
  if (tile.clusterPuts.length > 0 || tile.state !== null) {
    logHazard({
      home: tile.home,
      clusterIds: tile.clusterPuts.map((put) => put.stored.cluster.id),
      hzs: [...new Set(tile.clusterPuts.flatMap((put) => put.stored.cluster.hzs))].sort(),
    });
  }
}

async function commit(
  ports: SweeperPorts,
  stage: string,
  home: string,
  dueIds: ReadonlySet<string>,
  now: number,
): Promise<TileFold> {
  const once = async (): Promise<TileFold> => {
    const store = await ports.loadTile(home);
    const tile = foldTile({ home, store, dueIds, now, stage });
    await execute(tile, ports);
    return tile;
  };
  try {
    return await once();
  } catch (err) {
    if (!(err instanceof ConflictError)) throw err;
    return await once();
  }
}

async function onePass(
  ports: SweeperPorts,
  stage: string,
  now: number,
  seen: Map<string, { clusters: readonly Cluster[]; now: number }>,
): Promise<void> {
  const dueByHome = new Map<string, Set<string>>();
  for (const key of expiryBuckets(now)) {
    for (const hit of await ports.queryExpiry(key)) {
      const ids = dueByHome.get(hit.home) ?? new Set<string>();
      ids.add(hit.id);
      dueByHome.set(hit.home, ids);
    }
  }
  for (const home of [...dueByHome.keys()].sort()) {
    const due = dueByHome.get(home) ?? new Set<string>();
    const tile = await commit(ports, stage, home, due, now);
    seen.set(home, { clusters: tile.after, now });
  }
}

/**
 * One schedule invocation: `hazard.sweeperLoops` passes, `hazard.sweeperLoopGapS` apart.
 * No sleep after the last pass. Each pass reads the clock once and keeps that `now` for its retry.
 */
export async function runSweep(ports: SweeperPorts, env: SweeperEnv): Promise<void> {
  const seen = new Map<string, { clusters: readonly Cluster[]; now: number }>();
  let stamp = 0;
  const loops = config.hazard.sweeperLoops;
  for (let pass = 0; pass < loops; pass += 1) {
    const now = ports.now();
    stamp = now;
    await onePass(ports, env.stage, now, seen);
    if (pass + 1 < loops) await ports.sleep(config.hazard.sweeperLoopGapS * MS_PER_S);
  }
  emitMetrics(env.stage, gauges(seen), stamp);
}
