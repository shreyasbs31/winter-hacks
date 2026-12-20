import { useEffect, useRef, useState } from 'react';
import type { MapViewFactory, MapViewHandle } from '../adapters/map-view';
import { CONSOLE_AREAS, DEFAULT_BBOX, focusWindow, type BBox } from '../adapters/geohash';
import { hasTwinSimFrames, roadsFromTiles, type ConsoleScene } from '../model/scene';
import type { ConsoleSession, ConsoleSnapshot } from '../session/console-session';

function MapPane({
  maps,
  session,
  state,
  kohra,
  followMoves,
  focusBBox,
}: {
  readonly maps: MapViewFactory;
  readonly session: ConsoleSession;
  readonly state: ConsoleSnapshot;
  readonly kohra?: boolean;
  readonly followMoves: boolean;
  readonly focusBBox: BBox;
}) {
  const box = useRef<HTMLDivElement>(null);
  const handle = useRef<MapViewHandle | null>(null);
  const fittedVehicles = useRef(false);
  const [mapReady, setMapReady] = useState(false);
  const [mapFailed, setMapFailed] = useState(false);

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    let alive = true;
    let created: MapViewHandle | null = null;
    setMapFailed(false);
    el.replaceChildren();
    void maps(el)
      .then((view) => {
        created = view;
        if (!alive) {
          view.destroy();
          return;
        }
        handle.current = view;
        view.onClick((pos) => {
          void session.clickRoad(pos);
        });
        if (followMoves) {
          view.onMove((bbox) => {
            void session.setBBox(bbox);
          });
        }
        view.resize();
        view.fitBBox(focusBBox);
        if (followMoves) void session.setBBox(view.bbox());
        setMapReady(true);
        requestAnimationFrame(() => view.resize());
      })
      .catch(() => {
        if (alive) setMapFailed(true);
      });
    return () => {
      alive = false;
      created?.destroy();
      handle.current?.destroy();
      handle.current = null;
      el.replaceChildren();
      setMapReady(false);
    };
  }, [maps, session, followMoves]);

  useEffect(() => {
    const view = handle.current;
    if (!view || !mapReady) return;
    const roads = roadsFromTiles(state.tiles);
    view.setRoads(roads);
    const scene: ConsoleScene =
      kohra === undefined
        ? state.scene
        : {
            clusters: kohra ? state.scene.clusters : [],
            queues: kohra ? state.scene.queues : [],
            incidents: kohra ? state.scene.incidents : [],
            teams: kohra ? state.scene.teams : [],
            vehicles: state.scene.vehicles.filter((vehicle) => vehicle.kohra === kohra),
          };
    view.setScene(scene);
    const pending = kohra === false ? null : state.pending;
    view.setPendingSnap(
      pending ? pending.candidate.pos : null,
      pending ? pending.headings.map((item) => item.headingDeg) : [],
    );
    if (!fittedVehicles.current && scene.vehicles.length > 0) {
      fittedVehicles.current = true;
      const lats = scene.vehicles.map((vehicle) => vehicle.lat);
      const lons = scene.vehicles.map((vehicle) => vehicle.lon);
      view.fitBBox({
        minLat: Math.min(...lats),
        maxLat: Math.max(...lats),
        minLon: Math.min(...lons),
        maxLon: Math.max(...lons),
      });
    }
  }, [state, mapReady, kohra]);

  useEffect(() => {
    if (!mapReady) return;
    const view = handle.current;
    if (!view) return;
    view.fitBBox(focusBBox);
    if (followMoves) void session.setBBox(view.bbox());
  }, [focusBBox, followMoves, mapReady, session]);

  if (mapFailed) {
    return (
      <div className="map-stage">
        <p className="error" role="alert">
          The map could not load.
        </p>
      </div>
    );
  }

  return <div className="map-stage" ref={box} />;
}

export function LiveMapPage({
  maps,
  session,
  state,
}: {
  readonly maps: MapViewFactory;
  readonly session: ConsoleSession;
  readonly state: ConsoleSnapshot;
}) {
  const twin = hasTwinSimFrames(state.frames);
  const [focusBBox, setFocusBBox] = useState<BBox>(DEFAULT_BBOX);
  const teams = state.clusters.filter(
    (cluster) => cluster.kind === 'TEAM' && cluster.state === 'ACTIVE',
  );

  return (
    <section className="live-map">
      {twin ? (
        <div className="sim-maps">
          <div className="sim-pane">
            <h3>Without KOHRA</h3>
            <MapPane
              maps={maps}
              session={session}
              state={state}
              kohra={false}
              followMoves={false}
              focusBBox={focusBBox}
            />
          </div>
          <div className="sim-pane">
            <h3>With KOHRA</h3>
            <MapPane
              maps={maps}
              session={session}
              state={state}
              kohra={true}
              followMoves={true}
              focusBBox={focusBBox}
            />
          </div>
        </div>
      ) : (
        <MapPane
          maps={maps}
          session={session}
          state={state}
          followMoves={true}
          focusBBox={focusBBox}
        />
      )}
      <aside className="map-panel">
        <h2>Live map</h2>
        <p className="muted">MQTT {state.mqtt}</p>
        <div className="row">
          {CONSOLE_AREAS.map((area) => (
            <button
              key={area.id}
              type="button"
              className="secondary"
              onClick={() => setFocusBBox(focusWindow(area.bbox))}
            >
              {area.name}
            </button>
          ))}
        </div>
        {state.scene.vehicles.length > 0 && (
          <p className="badge simulated">SIMULATED vehicles on map</p>
        )}
        {twin && <p className="badge simulated">Without KOHRA and with KOHRA side by side</p>}
        {state.pending && (
          <div className="pending">
            <p>Pick the direction this marker protects.</p>
            <div className="row">
              {state.pending.headings.map((item) => (
                <button
                  key={item.dir}
                  type="button"
                  onClick={() => void session.placeTeam(item.dir)}
                >
                  Direction {item.dir === 1 ? 'along road' : 'against road'} (
                  {Math.round(item.headingDeg)}°)
                </button>
              ))}
              <button type="button" className="secondary" onClick={() => session.cancelPending()}>
                Cancel
              </button>
            </div>
          </div>
        )}
        <h3>Hazards</h3>
        {state.clusters.filter((cluster) => cluster.kind !== 'TEAM').length === 0 && (
          <p className="muted">No active hazards.</p>
        )}
        <ul className="plain">
          {state.clusters
            .filter((cluster) => cluster.kind !== 'TEAM')
            .map((cluster) => (
              <li key={cluster.id}>
                <span>
                  {cluster.lvl} {cluster.kind} · {state.vehicleTypes[cluster.id] ?? 'Unknown'} ·{' '}
                  {cluster.road.cls}
                </span>
              </li>
            ))}
        </ul>
        <h3>Emergency team</h3>
        {teams.length === 0 && state.placed.length === 0 && (
          <p className="muted">Click a road to place a marker.</p>
        )}
        <ul className="plain">
          {teams.map((cluster) => (
            <li key={cluster.id}>
              <span>
                TEAM {cluster.id} · {cluster.road.cls}
              </span>
              <button type="button" onClick={() => void session.removeTeam(cluster.id)}>
                Remove
              </button>
            </li>
          ))}
          {state.placed
            .filter((item) => !teams.some((cluster) => cluster.id === `C-${item.id}`))
            .map((item) => (
              <li key={item.id}>
                <span>TEAM {item.id}</span>
                <button type="button" onClick={() => void session.removeTeam(item.id)}>
                  Remove
                </button>
              </li>
            ))}
        </ul>
        <p className="attrib">© OpenStreetMap contributors</p>
      </aside>
    </section>
  );
}
