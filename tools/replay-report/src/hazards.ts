import {
  config,
  type AlertLevel,
  type Gh5,
  type Hz,
  type HzPayload,
  type LatLon,
  type TileCluster,
  type TileState,
  type VehicleProfile,
} from '@kohra/core/contracts';
import type { KnownHazardTarget } from '@kohra/core/detect';
import type { MatchSnapshot, RoadMatcher } from '@kohra/core/match';
import { distanceM } from '@kohra/core/match';
import { warningDistanceM } from '@kohra/core/relevance';

interface HeldFast {
  readonly id: Hz;
  readonly home: Gh5;
  readonly type: 'HARD_BRAKE' | 'STOPPED' | 'CRASH' | 'TEAM';
  readonly lat: number;
  readonly lon: number;
  readonly way: number | null;
  readonly dir: -1 | 1 | null;
  readonly layer: number | null;
  readonly eventTMs: number;
  readonly expiresAtMs: number;
}

interface HeldCluster {
  readonly cluster: TileCluster;
  readonly home: Gh5;
}

function expiryMs(payload: HzPayload): number {
  if (payload.type === 'TEAM_ON') {
    return payload.until ?? payload.t + config.ttl.teamDefaultMin * 60_000;
  }
  if (payload.type === 'HARD_BRAKE') return payload.t + config.ttl.amberS * 1000;
  if (payload.type === 'CRASH') return payload.t + config.ttl.crashS * 1000;
  return payload.t + config.ttl.redS * 1000;
}

function fastLevel(type: HeldFast['type']): AlertLevel {
  if (type === 'HARD_BRAKE') return 'AMBER';
  if (type === 'CRASH' || type === 'TEAM') return 'RED_PLUS';
  return 'RED';
}

function targetOf(
  input: {
    readonly ref: KnownHazardTarget['ref'];
    readonly home: Gh5;
    readonly lvl: AlertLevel;
    readonly head: LatLon;
    readonly tail: LatLon;
    readonly way: number | null;
    readonly dir: -1 | 1 | null;
    readonly layer: number | null;
  },
  pos: LatLon,
  match: MatchSnapshot,
  matcher: RoadMatcher,
  speedMs: number,
  profile: VehicleProfile,
  alertedAtMs: number | null,
): KnownHazardTarget {
  const proj = match.path === null ? null : matcher.index().projectOnPath(match.path, input.tail);
  return {
    ref: input.ref,
    home: input.home,
    lvl: input.lvl,
    head: input.head,
    tail: input.tail,
    way: input.way,
    dir: input.dir,
    layer: input.layer,
    alongPathM: proj ? proj.alongM : null,
    distanceM: distanceM(pos, input.tail),
    warnDistM: warningDistanceM(speedMs, profile, input.lvl),
    alertedAtMs,
  };
}

/** Held hazards reconstructed from recorded `hz` and `state` samples (FR-DET-04). */
export class ReplayHazards {
  private readonly fast = new Map<string, HeldFast>();
  private readonly clusters = new Map<string, HeldCluster>();
  private readonly tileSeqs = new Map<string, number>();

  applyHz(payload: HzPayload): void {
    if (payload.type === 'RESUMED') {
      this.fast.delete(payload.hz);
      return;
    }
    if (payload.type === 'TEAM_OFF') {
      this.fast.delete(payload.id);
      return;
    }
    if (
      payload.type !== 'HARD_BRAKE' &&
      payload.type !== 'STOPPED' &&
      payload.type !== 'CRASH' &&
      payload.type !== 'TEAM_ON'
    ) {
      return;
    }
    const id = payload.type === 'TEAM_ON' ? payload.id : 'hz' in payload ? payload.hz : null;
    if (id === null) return;
    const existing = this.fast.get(id);
    if (existing && payload.t < existing.eventTMs) return;
    this.fast.set(id, {
      id,
      home: payload.home,
      type: payload.type === 'TEAM_ON' ? 'TEAM' : payload.type,
      lat: payload.pos.lat,
      lon: payload.pos.lon,
      way: payload.road?.way ?? null,
      dir: payload.road?.dir ?? null,
      layer: payload.road?.layer ?? null,
      eventTMs: payload.t,
      expiresAtMs: expiryMs(payload),
    });
  }

  applyState(state: TileState): void {
    const prev = this.tileSeqs.get(state.gh5) ?? -1;
    if (state.seq <= prev) return;
    this.tileSeqs.set(state.gh5, state.seq);
    for (const [id, held] of this.clusters) {
      if (held.home === state.gh5) this.clusters.delete(id);
    }
    for (const cluster of state.clusters) {
      this.clusters.set(cluster.id, { cluster, home: state.gh5 });
      for (const member of cluster.hzs) this.fast.delete(member);
    }
    for (const cleared of state.cleared) this.clusters.delete(cleared);
  }

  targets(
    nowMs: number,
    pos: LatLon,
    match: MatchSnapshot,
    matcher: RoadMatcher,
    speedMs: number,
    profile: VehicleProfile,
    alertedAtMs: (ref: string) => number | null = () => null,
  ): readonly KnownHazardTarget[] {
    const out: KnownHazardTarget[] = [];
    const clustered = new Set<string>();
    for (const held of this.clusters.values()) {
      const cluster = held.cluster;
      if (cluster.expires <= nowMs || cluster.state !== 'ACTIVE') continue;
      for (const member of cluster.hzs) clustered.add(member);
      out.push(
        targetOf(
          {
            ref: cluster.id,
            home: held.home,
            lvl: cluster.lvl,
            head: { lat: cluster.head.lat, lon: cluster.head.lon },
            tail: { lat: cluster.tail.lat, lon: cluster.tail.lon },
            way: cluster.tail.way,
            dir: cluster.tail.dir,
            layer: cluster.tail.layer,
          },
          pos,
          match,
          matcher,
          speedMs,
          profile,
          alertedAtMs(cluster.id),
        ),
      );
    }
    for (const fast of this.fast.values()) {
      if (fast.expiresAtMs <= nowMs || clustered.has(fast.id)) continue;
      const point = { lat: fast.lat, lon: fast.lon };
      out.push(
        targetOf(
          {
            ref: fast.id,
            home: fast.home,
            lvl: fastLevel(fast.type),
            head: point,
            tail: point,
            way: fast.way,
            dir: fast.dir,
            layer: fast.layer,
          },
          pos,
          match,
          matcher,
          speedMs,
          profile,
          alertedAtMs(fast.id),
        ),
      );
    }
    return out;
  }

  places(nowMs: number): readonly {
    readonly ref: string;
    readonly home: Gh5;
    readonly lvl: AlertLevel;
    readonly lat: number;
    readonly lon: number;
    readonly way: number | null;
    readonly dir: -1 | 1 | null;
    readonly layer: number | null;
    readonly cls: TileCluster['road']['cls'] | null;
    readonly hdg: number | null;
  }[] {
    const places: Array<{
      readonly ref: string;
      readonly home: Gh5;
      readonly lvl: AlertLevel;
      readonly lat: number;
      readonly lon: number;
      readonly way: number | null;
      readonly dir: -1 | 1 | null;
      readonly layer: number | null;
      readonly cls: TileCluster['road']['cls'] | null;
      readonly hdg: number | null;
    }> = [];
    const clustered = new Set<string>();
    for (const held of this.clusters.values()) {
      const cluster = held.cluster;
      if (cluster.expires <= nowMs || cluster.state !== 'ACTIVE') continue;
      for (const member of cluster.hzs) clustered.add(member);
      places.push({
        ref: cluster.id,
        home: held.home,
        lvl: cluster.lvl,
        lat: cluster.tail.lat,
        lon: cluster.tail.lon,
        way: cluster.tail.way,
        dir: cluster.tail.dir,
        layer: cluster.tail.layer,
        cls: cluster.road.cls,
        hdg: null,
      });
    }
    for (const fast of this.fast.values()) {
      if (fast.expiresAtMs <= nowMs || clustered.has(fast.id)) continue;
      places.push({
        ref: fast.id,
        home: fast.home,
        lvl: fastLevel(fast.type),
        lat: fast.lat,
        lon: fast.lon,
        way: fast.way,
        dir: fast.dir,
        layer: fast.layer,
        cls: null,
        hdg: null,
      });
    }
    return places;
  }
}
