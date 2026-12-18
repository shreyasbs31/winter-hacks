import type { z } from 'zod';
import { Gh5 } from './primitives';
import { TileCluster } from './tile-state';

/** On `ops/clusters`: one cluster as in TileState, plus its home tile (TD 5). */
export const ClusterChange = TileCluster.extend({ gh5: Gh5 });
export type ClusterChange = z.infer<typeof ClusterChange>;
