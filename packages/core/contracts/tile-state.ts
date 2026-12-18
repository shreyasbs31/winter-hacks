import { z } from 'zod';
import {
  AlertLevel,
  ClusterId,
  ClusterKind,
  ClusterState,
  EpochMs,
  Gh5,
  Hz,
  RoadPoint,
  TileRoad,
} from './primitives';

/** One cluster as published in TileState (TD 5). `qlen` in metres. */
export const TileCluster = z.strictObject({
  id: ClusterId,
  lvl: AlertLevel,
  kind: ClusterKind,
  state: ClusterState,
  road: TileRoad,
  head: RoadPoint,
  tail: RoadPoint,
  qlen: z.number().nonnegative(),
  members: z.number().int().nonnegative(),
  warned: z.number().int().nonnegative(),
  hzs: z.array(Hz),
  since: EpochMs,
  updated: EpochMs,
  expires: EpochMs,
});
export type TileCluster = z.infer<typeof TileCluster>;

/**
 * Retained on `state/{gh5}` (TD 5). Phones ignore a snapshot whose `seq` is not higher than the
 * last one; `cleared` lists clusters cleared or expired in the last `clear.listedS`.
 */
export const TileState = z.strictObject({
  v: z.literal(1),
  gh5: Gh5,
  seq: z.number().int().nonnegative(),
  ts: EpochMs,
  clusters: z.array(TileCluster),
  cleared: z.array(ClusterId),
});
export type TileState = z.infer<typeof TileState>;
