import {
  SimCommand,
  config,
  type ClusterChange,
  type Hz,
  type HzPayload,
  type IncidentDetail,
  type IncidentSummary,
  type LatLon,
  type RoadDir,
  type RoadTile,
  type SimFrame,
  type StageConfig,
  type TileState,
  type VehicleProfile,
} from '@kohra/core/contracts';
import { createRoadIndex, type WaySnapCandidate } from '@kohra/core/match';
import type { AuthSession } from '../adapters/auth';
import type { ConsoleAdapters } from '../adapters';
import { DEFAULT_BBOX, gh5sCovering, type BBox } from '../adapters/geohash';
import { incidentFromChange, sortIncidents } from '../model/incidents';
import {
  buildConsoleScene,
  roadsFromTiles,
  simEstimateRows,
  type ConsoleScene,
} from '../model/scene';
import { buildTeamOff, buildTeamOn, eventRoadForDir, teamMarkerIdFromCluster } from '../model/team';
import { clusterVehicleTypeText } from '../model/vehicle-type';

export interface PendingMarker {
  readonly candidate: WaySnapCandidate;
  readonly headings: readonly { readonly dir: RoadDir; readonly headingDeg: number }[];
}

export interface PlacedTeam {
  readonly id: string;
  readonly pos: LatLon;
  readonly road: ReturnType<typeof eventRoadForDir>;
  readonly gh5: string;
}

export interface ConsoleSnapshot {
  readonly session: AuthSession | null;
  readonly clusters: readonly ClusterChange[];
  readonly incidents: readonly IncidentSummary[];
  readonly frames: readonly SimFrame[];
  readonly tiles: readonly RoadTile[];
  readonly scene: ConsoleScene;
  readonly bbox: BBox;
  readonly mqtt: string;
  readonly apiReady: boolean;
  readonly banner: string | null;
  readonly pending: PendingMarker | null;
  readonly placed: readonly PlacedTeam[];
  readonly estimates: ReturnType<typeof simEstimateRows>;
  readonly vehicleTypes: Readonly<Record<string, string>>;
}

type Listener = () => void;

export class ConsoleSession {
  private session: AuthSession | null = null;
  private clusters = new Map<string, ClusterChange>();
  private incidents = new Map<string, IncidentSummary>();
  private frames: SimFrame[] = [];
  private tiles: RoadTile[] = [];
  private bbox: BBox = DEFAULT_BBOX;
  private bboxSeq = 0;
  private mqtt = 'disconnected';
  private banner: string | null = null;
  private pending: PendingMarker | null = null;
  private placed: PlacedTeam[] = [];
  private unsubMessage: (() => void) | undefined;
  private unsubStatus: (() => void) | undefined;
  private listeners = new Set<Listener>();
  private started = false;
  private cached: ConsoleSnapshot | null = null;
  private mqttRetryTimer: ReturnType<typeof setTimeout> | null = null;
  private ageTimer: ReturnType<typeof setInterval> | null = null;
  private tokenTimer: ReturnType<typeof setInterval> | null = null;
  private mqttIdToken: string | null = null;
  private profByHz = new Map<Hz, VehicleProfile>();
  private tileSeq = new Map<string, number>();
  private tileLive = new Map<string, Set<string>>();

  constructor(private readonly adapters: ConsoleAdapters) {}

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  snapshot(): ConsoleSnapshot {
    if (this.cached) return this.cached;
    const nowMs = this.adapters.clock.nowMs();
    const clusters = [...this.clusters.values()].filter(
      (cluster) => cluster.state === 'ACTIVE' && cluster.expires >= nowMs,
    );
    const incidents = sortIncidents([...this.incidents.values()], this.clusters);
    const roads = roadsFromTiles(this.tiles);
    const vehicleTypes: Record<string, string> = {};
    for (const cluster of clusters) {
      vehicleTypes[cluster.id] = clusterVehicleTypeText(cluster, this.profByHz);
    }
    this.cached = {
      session: this.session,
      clusters,
      incidents,
      frames: this.frames,
      tiles: this.tiles,
      scene: buildConsoleScene({
        clusters,
        incidents,
        frames: this.frames,
        roads,
        tiles: this.tiles,
        nowMs,
      }),
      bbox: this.bbox,
      mqtt: this.mqtt,
      apiReady: this.adapters.http.apiConfigured(),
      banner: this.banner,
      pending: this.pending,
      placed: this.placed,
      estimates: simEstimateRows(this.frames),
      vehicleTypes,
    };
    return this.cached;
  }

  stage(): StageConfig {
    return this.adapters.stage;
  }

  async restore(): Promise<AuthSession | null> {
    const restored = await this.adapters.auth.restore();
    if (restored) await this.enter(restored);
    return restored;
  }

  async enter(session: AuthSession): Promise<void> {
    this.session = session;
    this.banner = null;
    this.emit();
    await this.startLive();
  }

  async leave(): Promise<void> {
    this.started = false;
    if (this.mqttRetryTimer) {
      clearTimeout(this.mqttRetryTimer);
      this.mqttRetryTimer = null;
    }
    if (this.ageTimer) {
      clearInterval(this.ageTimer);
      this.ageTimer = null;
    }
    if (this.tokenTimer) {
      clearInterval(this.tokenTimer);
      this.tokenTimer = null;
    }
    this.unsubMessage?.();
    this.unsubStatus?.();
    this.unsubMessage = undefined;
    this.unsubStatus = undefined;
    this.profByHz.clear();
    this.tileSeq.clear();
    this.tileLive.clear();
    await this.adapters.messaging.disconnect().catch(() => undefined);
    await this.adapters.auth.signOut();
    this.adapters.storage.clearAttachedIdentity();
    this.session = null;
    this.clusters.clear();
    this.incidents.clear();
    this.frames = [];
    this.pending = null;
    this.emit();
  }

  async setBBox(bbox: BBox): Promise<void> {
    const seq = (this.bboxSeq += 1);
    const tiles = [...(await this.adapters.tiles.loadBBox(bbox))];
    if (seq !== this.bboxSeq) return;
    this.bbox = bbox;
    this.tiles = tiles;
    if (this.tiles.length === 0 && gh5sCovering(bbox).length > 24) {
      this.banner = 'Zoom in to load road tiles for this view.';
    } else if (this.banner === 'Zoom in to load road tiles for this view.') {
      this.banner = null;
    }
    await this.subscribeLoadedState();
    this.emit();
    if (this.session && this.adapters.http.apiConfigured() && this.session.idToken) {
      await this.paintClusters();
    }
  }

  private async subscribeLoadedState(): Promise<void> {
    if (this.adapters.messaging.status() !== 'connected') return;
    const loaded = new Set(this.tiles.map((tile) => tile.gh5));
    for (const gh5 of [...this.tileLive.keys()]) {
      if (!loaded.has(gh5)) this.tileLive.delete(gh5);
    }
    const result = await this.adapters.messaging.subscribeStateTiles(
      this.tiles.map((tile) => tile.gh5),
    );
    if (result.dropped > 0) {
      this.banner = `Zoom in to load live state for every visible tile. This connection can hold ${result.subscribed} tile subscriptions.`;
    } else if (this.banner?.startsWith('Zoom in to load live state for every visible tile.')) {
      this.banner = this.adapters.http.apiConfigured()
        ? null
        : 'Incident API is not configured on this stage (incidentApiDomain is null). Live MQTT still runs when the broker is available.';
    }
  }

  async clickRoad(pos: LatLon): Promise<void> {
    if (this.tiles.length === 0) {
      this.tiles = [...(await this.adapters.tiles.loadBBox(this.bbox))];
    }
    const index = createRoadIndex(this.tiles);
    // A map click is coarser than a GPS fix; search farther than match.radiusM.
    const snaps = index.snapPoint(pos, config.match.radiusM * config.match.radiusAccFactor * 4);
    const candidate = snaps[0];
    if (!candidate) {
      this.pending = null;
      this.banner = 'No road within snap radius. Click closer to a mapped road.';
      this.emit();
      return;
    }
    const headings = candidate.allowedDirs.map((dir) => ({
      dir,
      headingDeg:
        dir === candidate.match.dir
          ? candidate.match.segmentHeadingDeg
          : (candidate.match.segmentHeadingDeg + 180) % 360,
    }));
    this.pending = { candidate, headings };
    this.banner = null;
    this.emit();
  }

  cancelPending(): void {
    this.pending = null;
    this.emit();
  }

  async placeTeam(dir: RoadDir): Promise<void> {
    const pending = this.pending;
    if (!pending || !this.session) return;
    const road = eventRoadForDir(pending.candidate.match, dir);
    const event = buildTeamOn({
      nowMs: this.adapters.clock.nowMs(),
      pos: pending.candidate.pos,
      road,
    });
    await this.adapters.messaging.publishResponder(event);
    this.placed = [
      ...this.placed,
      { id: event.id, pos: event.pos, road: event.road, gh5: event.gh5 },
    ];
    this.pending = null;
    this.emit();
  }

  async removeTeam(clusterId: string): Promise<void> {
    const markerId = teamMarkerIdFromCluster(clusterId) ?? clusterId;
    const local = this.placed.find((item) => item.id === markerId);
    const cluster = this.clusters.get(clusterId.startsWith('C-') ? clusterId : `C-${markerId}`);
    const nowMs = this.adapters.clock.nowMs();
    if (local) {
      const event = buildTeamOff({
        nowMs,
        id: local.id,
        pos: local.pos,
        road: local.road,
        gh5: local.gh5,
      });
      await this.adapters.messaging.publishResponder(event);
      this.placed = this.placed.filter((item) => item.id !== local.id);
      this.emit();
      return;
    }
    if (!cluster || cluster.kind !== 'TEAM') return;
    const road = eventRoadForDir(
      {
        way: cluster.road.way,
        dir: cluster.road.dir,
        sM: cluster.head.s,
        lateralM: 0,
        cls: cluster.road.cls,
        layer: cluster.road.layer,
        bridge: false,
        tunnel: false,
        link: false,
        name: null,
        speedLimitKmh: null,
        wayLengthM: cluster.head.s,
        segmentHeadingDeg: 0,
      },
      cluster.road.dir,
    );
    const event = buildTeamOff({
      nowMs,
      id: markerId,
      pos: { lat: cluster.head.lat, lon: cluster.head.lon },
      road,
      gh5: cluster.gh5,
    });
    await this.adapters.messaging.publishResponder(event);
  }

  async loadIncident(id: string): Promise<IncidentDetail | null> {
    const session = await this.freshSession();
    if (!session || !this.adapters.http.apiConfigured() || !session.idToken) return null;
    return this.adapters.http.incident(id, session.idToken);
  }

  private async freshSession(): Promise<AuthSession | null> {
    if (!this.session) return null;
    if (this.session.local) return this.session;
    const refreshed = await this.adapters.auth.refresh();
    if (refreshed) {
      this.session = refreshed;
      if (
        this.started &&
        !refreshed.local &&
        refreshed.idToken !== this.mqttIdToken &&
        this.mqtt !== 'disconnected'
      ) {
        try {
          await this.adapters.messaging.connect(refreshed.idToken);
          this.mqttIdToken = refreshed.idToken;
          await this.adapters.messaging.subscribeLive();
          await this.subscribeLoadedState();
          this.mqtt = this.adapters.messaging.status();
        } catch {
          this.scheduleMqttRetry();
        }
      }
      return refreshed;
    }
    return this.session;
  }

  async sendSim(cmd: 'start' | 'stop' | 'reset', scenario: string, adoption: number, seed: number) {
    const command = SimCommand.parse({ v: 1, cmd, scenario, adoption, seed });
    await this.adapters.messaging.publishSimCommand(command);
  }

  private async startLive(): Promise<void> {
    if (this.started) return;
    this.started = true;
    const session = this.session;
    if (!session) return;

    this.tiles = [...(await this.adapters.tiles.loadBBox(this.bbox))];

    if (!this.adapters.http.apiConfigured()) {
      this.banner =
        'Incident API is not configured on this stage (incidentApiDomain is null). Live MQTT still runs when the broker is available.';
    } else if (session.idToken) {
      await this.attachOnce((await this.freshSession()) ?? session);
      await this.paintRest();
    }

    this.unsubStatus = this.adapters.messaging.onStatus((status) => {
      this.mqtt = status;
      this.emit();
    });
    this.unsubMessage = this.adapters.messaging.onMessage((message) => {
      if (message.kind === 'clusters') this.applyCluster(message.payload);
      if (message.kind === 'incidents') this.applyIncident(message.payload);
      if (message.kind === 'sim') this.frames = [...this.frames.slice(-40), message.payload];
      if (message.kind === 'state') this.applyTileState(message.payload);
      if (message.kind === 'hz') this.applyHz(message.payload);
      this.emit();
    });

    try {
      const live = (await this.freshSession()) ?? session;
      await this.adapters.messaging.connect(live.local ? null : live.idToken);
      this.mqttIdToken = live.local ? null : live.idToken;
      await this.adapters.messaging.subscribeLive();
      await this.subscribeLoadedState();
      this.mqtt = this.adapters.messaging.status();
    } catch (err) {
      this.mqtt = 'disconnected';
      const message = err instanceof Error ? err.message : 'MQTT connect failed.';
      this.banner = this.banner ? `${this.banner} ${message}` : message;
      this.scheduleMqttRetry();
    }
    if (!this.ageTimer) {
      this.ageTimer = setInterval(() => this.emit(), 1000);
    }
    if (!this.tokenTimer) {
      this.tokenTimer = setInterval(() => {
        void this.freshSession().then(() => this.emit());
      }, 60_000);
    }
    this.emit();
  }

  private scheduleMqttRetry(): void {
    if (this.mqttRetryTimer) return;
    this.mqttRetryTimer = setTimeout(() => {
      this.mqttRetryTimer = null;
      const session = this.session;
      if (!session || !this.started) return;
      void this.freshSession()
        .then((live) => {
          const current = live ?? session;
          return this.adapters.messaging
            .connect(current.local ? null : current.idToken)
            .then(() => {
              this.mqttIdToken = current.local ? null : current.idToken;
            })
            .then(() => this.attachOnce(current));
        })
        .then(() => this.adapters.messaging.subscribeLive())
        .then(() => this.subscribeLoadedState())
        .then(() => {
          this.mqtt = this.adapters.messaging.status();
          this.emit();
        })
        .catch(() => this.scheduleMqttRetry());
    }, 2000);
  }

  private async attachOnce(session: AuthSession): Promise<void> {
    if (!session.identityId) {
      this.banner = 'Signed in, but Cognito did not return an identity id for IoT attach.';
      return;
    }
    if (this.adapters.storage.readAttachedIdentity() === session.identityId) return;
    try {
      await this.adapters.http.attach(session.identityId, session.idToken);
      this.adapters.storage.writeAttachedIdentity(session.identityId);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'IoT attach failed.';
      this.banner = message;
    }
  }

  private async paintRest(): Promise<void> {
    await Promise.all([this.paintClusters(), this.paintIncidents()]);
  }

  private async paintClusters(): Promise<void> {
    const session = await this.freshSession();
    if (!session?.idToken) return;
    try {
      const clusters = await this.adapters.http.clusters(this.bbox, session.idToken);
      for (const cluster of clusters) this.applyCluster(cluster);
      this.emit();
    } catch (err) {
      this.banner = err instanceof Error ? err.message : 'Could not load clusters.';
      this.emit();
    }
  }

  private async paintIncidents(): Promise<void> {
    const session = await this.freshSession();
    if (!session?.idToken) return;
    try {
      const incidents = await this.adapters.http.incidents(session.idToken);
      this.incidents = new Map(incidents.map((incident) => [incident.id, incident]));
      this.emit();
    } catch (err) {
      this.banner = err instanceof Error ? err.message : 'Could not load incidents.';
      this.emit();
    }
  }

  private applyHz(payload: HzPayload): void {
    if (!('prof' in payload) || payload.hz === null) return;
    this.profByHz.set(payload.hz, payload.prof);
  }

  private applyTileState(state: TileState): void {
    const previousSeq = this.tileSeq.get(state.gh5);
    if (previousSeq !== undefined && state.seq <= previousSeq) return;
    this.tileSeq.set(state.gh5, state.seq);
    const live = new Set(state.clusters.map((cluster) => cluster.id));
    this.tileLive.set(state.gh5, live);
    for (const [id, cluster] of this.clusters) {
      if (cluster.gh5 === state.gh5 && !live.has(id)) this.clusters.delete(id);
    }
    for (const cluster of state.clusters) {
      this.applyCluster({ ...cluster, gh5: state.gh5 });
    }
    for (const id of state.cleared) this.clusters.delete(id);
  }

  private applyCluster(cluster: ClusterChange): void {
    const previous = this.clusters.get(cluster.id);
    if (previous && cluster.updated < previous.updated) return;
    if (
      cluster.state === 'CLEARED' ||
      cluster.state === 'EXPIRED' ||
      cluster.expires < this.adapters.clock.nowMs()
    ) {
      this.clusters.delete(cluster.id);
      this.tileLive.get(cluster.gh5)?.delete(cluster.id);
      return;
    }
    const live = this.tileLive.get(cluster.gh5);
    if (live && !live.has(cluster.id)) return;
    this.clusters.set(cluster.id, cluster);
  }

  private applyIncident(change: Parameters<typeof incidentFromChange>[0]): void {
    const previous = this.incidents.get(change.id);
    if (previous && change.updated < previous.updated) return;
    this.incidents.set(change.id, incidentFromChange(change, previous));
  }

  private emit(): void {
    this.cached = null;
    for (const listener of this.listeners) listener();
  }
}
