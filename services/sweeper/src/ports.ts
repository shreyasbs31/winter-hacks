import type { DomainPutEventsEntry } from '@kohra/core/contracts';
import type { ExpiryHit } from '@kohra/hazard/expiry';
import type { PlannedPublish, StoredCluster, TileMeta, TileStore } from '@kohra/hazard/types';

/** The only side effects. Unit tests pass an in-memory implementation. No real sleep, no AWS. */
export interface SweeperPorts {
  queryExpiry(exp: string): Promise<readonly ExpiryHit[]>;
  loadTile(home: string): Promise<TileStore>;
  putCluster(home: string, stored: StoredCluster, oldVer: number): Promise<void>;
  putMeta(home: string, meta: TileMeta, previous: TileMeta): Promise<void>;
  putDomain(entries: readonly DomainPutEventsEntry[]): Promise<void>;
  publish(message: PlannedPublish): Promise<void>;
  sleep(ms: number): Promise<void>;
  now(): number;
}
