import { useEffect, useMemo, useRef, useState } from 'react';
import type { MapLabels, MapViewFactory, MapViewHandle } from '../adapters/map-view';
import type { ScreenProps } from './onboarding';
import { ChevronLeftIcon, RecenterIcon } from './icons';
import { roadSpeedsView } from './road-speeds';

type Status = 'loading' | 'ready' | 'failed';

/** PRD 6.17: the map view; the engine's scene drawn through the MapView adapter. */
export function MapScreen({
  engine,
  state,
  text,
  maps,
  hidden,
}: ScreenProps & { readonly maps: MapViewFactory; readonly hidden: boolean }) {
  const box = useRef<HTMLDivElement>(null);
  const handle = useRef<MapViewHandle | null>(null);
  const [status, setStatus] = useState<Status>('loading');
  const [following, setFollowing] = useState(true);
  const reduceMotion = state.reducedMotion;

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    let alive = true;
    let created: MapViewHandle | null = null;
    el.replaceChildren();
    maps(el, { reduceMotion })
      .then((h) => {
        created = h;
        if (!alive) {
          h.destroy();
          return;
        }
        handle.current = h;
        h.onFollowChange(setFollowing);
        setStatus('ready');
      })
      .catch(() => {
        if (alive) setStatus('failed');
      });
    return () => {
      alive = false;
      created?.destroy();
      handle.current?.destroy();
      handle.current = null;
      el.replaceChildren();
    };
  }, [maps, reduceMotion]);

  const labels = useMemo<MapLabels>(
    () => ({
      word: (kind) => text.alert.words[kind],
      metres: (m) => `${Math.round(m)} ${text.alert.unit}`,
      brakeHere: text.map.brakeHere,
    }),
    [text],
  );

  useEffect(() => {
    const h = handle.current;
    if (!h || status !== 'ready') return;
    h.setRoads(engine.mapWays());
    h.setScene(engine.mapScene(), labels);
  }, [engine, state, status, labels]);

  useEffect(() => {
    if (!hidden) handle.current?.resize();
  }, [hidden]);

  const { limitKmh } = roadSpeedsView(state.safeSpeedKmh, state.speedLimitKmh);
  const over = state.speedAmberWarning;

  return (
    <section className="map-view" hidden={hidden} aria-hidden={hidden}>
      <div className="map-stage" ref={box} />

      <header className="map-top">
        <button className="map-back" onClick={() => engine.closeMap()}>
          <ChevronLeftIcon />
          <span>{text.map.back}</span>
        </button>
        <div className="map-speeds">
          {limitKmh !== null && (
            <span className="roundel small" aria-label={text.drive.speedLimitLabel}>
              {limitKmh}
            </span>
          )}
          <div className={`map-speed${over ? ' over' : ''}`}>
            <strong>{Math.round(state.speedKmh)}</strong>
            <span>{text.drive.speedUnit}</span>
          </div>
        </div>
      </header>

      {status !== 'ready' && (
        <p className="map-toast" role="status">
          {status === 'failed' ? text.map.failed : text.map.loading}
        </p>
      )}
      {status === 'ready' && !state.hasLocation && (
        <p className="map-toast" role="status">
          {text.map.waitingGps}
        </p>
      )}

      <footer className="map-bottom">
        <div className="map-legend" aria-hidden="true">
          <span className="legend-item">
            <i className="swatch queue" />
            {text.map.queue}
          </span>
          <span className="legend-item">
            <i className="swatch zone" />
            {text.map.brakeZone}
          </span>
        </div>
        {!following && status === 'ready' && (
          <button className="map-recenter" onClick={() => handle.current?.recenter()}>
            <RecenterIcon size={20} />
            <span>{text.map.recenter}</span>
          </button>
        )}
      </footer>
    </section>
  );
}
