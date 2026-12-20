import type { DomainPutEventsEntry } from '@kohra/core/contracts';
import { deviceTtlEpochS } from './clock';
import { decodeRecords } from './decode';
import { ConflictError } from './errors';
import { emitMetrics, logHazard } from './metrics';
import { hazardStarterDids, homesOf, planBatch, type BatchPlan } from './plan';
import type {
  DeviceState,
  MetricPoint,
  PlannedPublish,
  RawRecord,
  StageFlags,
  StoredCluster,
  TileMeta,
  TileStore,
} from './types';

export interface HazardEnv {
  readonly stage: string;
  readonly flags: StageFlags;
  readonly hashSalt: string;
}

/** The only side effects. Unit tests pass an in-memory implementation. */
export interface HazardPorts {
  loadTile(home: string): Promise<TileStore>;
  loadDevices(dids: readonly string[]): Promise<Readonly<Record<string, DeviceState>>>;
  putCluster(home: string, stored: StoredCluster, oldVer: number): Promise<void>;
  putDevice(did: string, state: DeviceState, ttlEpochS: number, oldVer: number): Promise<void>;
  putMeta(home: string, meta: TileMeta, previous: TileMeta): Promise<void>;
  publish(message: PlannedPublish): Promise<void>;
  putDomain(entries: readonly DomainPutEventsEntry[]): Promise<void>;
  sleep(ms: number): Promise<void>;
  now(): number;
}

async function execute(
  plan: BatchPlan,
  ports: HazardPorts,
  started: number,
  stage: string,
): Promise<void> {
  for (const tile of plan.tiles) {
    // Bus first, then the row that stores `sent`. A failed put is retried. A put that lands
    // and a write that does not can emit the same event twice; Q24 treats that as safe.
    if (tile.domain.length > 0) await ports.putDomain(tile.domain);
    for (const put of tile.clusterPuts) await ports.putCluster(tile.home, put.stored, put.oldVer);
    for (const put of tile.devicePuts) {
      await ports.putDevice(put.did, put.state, deviceTtlEpochS(started), put.state.ver - 1);
    }
    if (tile.state !== null && tile.meta !== null) {
      if (tile.delayMs > 0) await ports.sleep(tile.delayMs);
      await ports.publish(tile.state);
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
  const metrics: MetricPoint[] = [...plan.unscoped, ...plan.tiles.flatMap((tile) => tile.metrics)];
  if (metrics.length > 0) emitMetrics(stage, metrics, started);
}

/**
 * One Kinesis batch. A lost conditional write is re-read once and folded again at the same `now`,
 * so the service clock does not move during the retry (TD 7, TD 21).
 */
export async function runBatch(
  raw: readonly RawRecord[],
  ports: HazardPorts,
  env: HazardEnv,
): Promise<void> {
  const now = ports.now();
  const once = async (): Promise<void> => {
    const records = decodeRecords(raw, env.flags);
    const tiles: Record<string, TileStore> = {};
    for (const home of homesOf(records)) tiles[home] = await ports.loadTile(home);
    const devices = await ports.loadDevices(hazardStarterDids(records));
    const plan = planBatch({
      records,
      tiles,
      devices,
      now,
      stage: env.stage,
      hashSalt: env.hashSalt,
    });
    await execute(plan, ports, now, env.stage);
  };
  try {
    await once();
  } catch (err) {
    if (!(err instanceof ConflictError)) throw err;
    await once();
  }
}
