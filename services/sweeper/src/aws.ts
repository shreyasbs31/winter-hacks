import { createBindings, type TableNames } from '@kohra/hazard/aws';
import type { SweeperPorts } from './ports';

/** The Hazard Service's clients. Conditions and the expiry query stay there. */
export function createSweeperPorts(names: TableNames): SweeperPorts {
  const bound = createBindings(names);
  return {
    queryExpiry: (exp) => bound.queryExpiry(exp),
    loadTile: (home) => bound.ports.loadTile(home),
    putCluster: (home, stored, oldVer) => bound.ports.putCluster(home, stored, oldVer),
    putMeta: (home, meta, previous) => bound.ports.putMeta(home, meta, previous),
    putDomain: (entries) => bound.ports.putDomain(entries),
    publish: (message) => bound.ports.publish(message),
    sleep: (ms) => bound.ports.sleep(ms),
    now: () => bound.ports.now(),
  };
}
