import type { AlertLevel, StageConfig } from '@kohra/core/contracts';
import { distanceM } from '@kohra/core/match';
import type {
  AddLayerObject,
  ExpressionSpecification,
  Map as MapLibreMap,
  Source,
  StyleSpecification,
} from 'maplibre-gl';
import type { MapHazard, MapScene, TraceWays } from '../engine';

/** Text the map draws, in the driver's language. */
export interface MapLabels {
  word(kind: MapHazard['kind']): string;
  metres(m: number): string;
  readonly brakeHere: string;
}

export interface MapViewOptions {
  readonly reduceMotion: boolean;
}

/** TD 12.8: the only code that touches MapLibre GL JS. */
export interface MapViewHandle {
  setRoads(ways: TraceWays): void;
  setScene(scene: MapScene, labels: MapLabels): void;
  recenter(): void;
  onFollowChange(listener: (following: boolean) => void): void;
  resize(): void;
  destroy(): void;
}

export type MapViewFactory = (
  container: HTMLElement,
  options: MapViewOptions,
) => Promise<MapViewHandle>;

interface Feature {
  readonly type: 'Feature';
  readonly properties: Readonly<Record<string, string | number>>;
  readonly geometry:
    | { readonly type: 'Point'; readonly coordinates: [number, number] }
    | { readonly type: 'LineString'; readonly coordinates: [number, number][] };
}

interface FeatureCollection {
  readonly type: 'FeatureCollection';
  features: Feature[];
}

type DataSource = Source & { setData(data: FeatureCollection): Promise<void> };

const EMPTY: FeatureCollection = { type: 'FeatureCollection', features: [] };
const LEVELS: readonly AlertLevel[] = ['AMBER', 'RED', 'RED_PLUS'];
const LEVEL_RGB: Readonly<Record<AlertLevel, string>> = {
  AMBER: '247, 181, 0',
  RED: '255, 77, 94',
  RED_PLUS: '255, 45, 85',
};
const FOLLOW_ZOOM = 16;
const FOLLOW_PITCH = 45;
const SOURCES = ['k-zones', 'k-queues', 'k-hazards', 'k-me'] as const;

const levelColor: ExpressionSpecification = [
  'match',
  ['get', 'lvl'],
  'AMBER',
  `rgb(${LEVEL_RGB.AMBER})`,
  'RED',
  `rgb(${LEVEL_RGB.RED})`,
  `rgb(${LEVEL_RGB.RED_PLUS})`,
];

function roadWidth(scale: number): ExpressionSpecification {
  const byClass = (big: number, mid: number, small: number): ExpressionSpecification => [
    'match',
    ['get', 'cls'],
    ['motorway', 'trunk'],
    big * scale,
    ['primary', 'secondary'],
    mid * scale,
    small * scale,
  ];
  return [
    'interpolate',
    ['exponential', 1.6],
    ['zoom'],
    10,
    byClass(2, 1.4, 0.6),
    18,
    byClass(22, 16, 9),
  ];
}

/** Roads of our own tiles on the app's night background (FR-MAP-02 without a map key). */
function tileRoadStyle(): StyleSpecification {
  return {
    version: 8,
    sources: {
      'k-roads': {
        type: 'geojson',
        data: { type: 'FeatureCollection', features: [] },
        attribution: '© OpenStreetMap contributors',
      },
    },
    layers: [
      { id: 'k-bg', type: 'background', paint: { 'background-color': '#0c1023' } },
      {
        id: 'k-roads-casing',
        type: 'line',
        source: 'k-roads',
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: { 'line-color': '#04060d', 'line-width': roadWidth(1.5) },
      },
      {
        id: 'k-roads',
        type: 'line',
        source: 'k-roads',
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: {
          'line-color': [
            'match',
            ['get', 'cls'],
            ['motorway', 'trunk'],
            '#7c87c4',
            ['primary', 'secondary'],
            '#5b6498',
            '#3c4370',
          ],
          'line-width': roadWidth(1),
        },
      },
    ],
  };
}

function amazonStyleUrl(stage: StageConfig, key: string): string {
  return `https://maps.geo.${stage.region}.amazonaws.com/v2/styles/Standard/descriptor?color-scheme=Dark&key=${encodeURIComponent(key)}`;
}

function kohraLayers(): AddLayerObject[] {
  const zones: AddLayerObject[] = LEVELS.map((lvl) => ({
    id: `k-zone-${lvl}`,
    type: 'line',
    source: 'k-zones',
    filter: ['==', ['get', 'lvl'], lvl],
    layout: { 'line-cap': 'butt', 'line-join': 'round' },
    paint: {
      'line-width': ['interpolate', ['linear'], ['zoom'], 12, 6, 18, 30],
      'line-gradient': [
        'interpolate',
        ['linear'],
        ['line-progress'],
        0,
        `rgba(${LEVEL_RGB[lvl]}, 0.7)`,
        1,
        `rgba(${LEVEL_RGB[lvl]}, 0)`,
      ],
    },
  }));
  return [
    ...zones,
    {
      id: 'k-queue-casing',
      type: 'line',
      source: 'k-queues',
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: {
        'line-color': '#04060d',
        'line-width': ['interpolate', ['linear'], ['zoom'], 12, 6, 18, 16],
      },
    },
    {
      id: 'k-queue',
      type: 'line',
      source: 'k-queues',
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: {
        'line-color': levelColor,
        'line-width': ['interpolate', ['linear'], ['zoom'], 12, 3.5, 18, 10],
      },
    },
    {
      id: 'k-hazard-halo',
      type: 'circle',
      source: 'k-hazards',
      paint: { 'circle-radius': 20, 'circle-color': levelColor, 'circle-opacity': 0.25 },
    },
    {
      id: 'k-hazard',
      type: 'circle',
      source: 'k-hazards',
      paint: {
        'circle-radius': 9,
        'circle-color': levelColor,
        'circle-stroke-width': ['match', ['get', 'lvl'], 'RED_PLUS', 3.5, 2],
        'circle-stroke-color': ['match', ['get', 'lvl'], 'RED_PLUS', '#ffffff', '#0b0e1f'],
      },
    },
    {
      id: 'k-me-halo',
      type: 'circle',
      source: 'k-me',
      paint: { 'circle-radius': 26, 'circle-color': '#b9c6ff', 'circle-opacity': 0.16 },
    },
    {
      id: 'k-me',
      type: 'symbol',
      source: 'k-me',
      layout: {
        'icon-image': 'k-me',
        'icon-rotate': ['get', 'heading'],
        'icon-rotation-alignment': 'map',
        'icon-pitch-alignment': 'map',
        'icon-allow-overlap': true,
        'icon-ignore-placement': true,
      },
    },
  ];
}

/** The driver's own marker: a white-rimmed periwinkle arrow pointing along the heading. */
function arrowImage(): ImageData | null {
  const size = 64;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.beginPath();
  ctx.moveTo(32, 6);
  ctx.lineTo(54, 56);
  ctx.lineTo(32, 44);
  ctx.lineTo(10, 56);
  ctx.closePath();
  ctx.fillStyle = '#b9c6ff';
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 5;
  ctx.lineJoin = 'round';
  ctx.stroke();
  ctx.fill();
  return ctx.getImageData(0, 0, size, size);
}

function lineFeature(
  coords: readonly { lat: number; lon: number }[],
  props: Feature['properties'],
): Feature {
  return {
    type: 'Feature',
    properties: props,
    geometry: { type: 'LineString', coordinates: coords.map((p) => [p.lon, p.lat]) },
  };
}

function pointFeature(p: { lat: number; lon: number }, props: Feature['properties']): Feature {
  return {
    type: 'Feature',
    properties: props,
    geometry: { type: 'Point', coordinates: [p.lon, p.lat] },
  };
}

function roadsCollection(ways: TraceWays): FeatureCollection {
  const features: Feature[] = [];
  for (const way of ways.values()) {
    features.push(lineFeature(way.points, { cls: way.cls }));
  }
  return { type: 'FeatureCollection', features };
}

interface Label {
  readonly key: string;
  readonly lat: number;
  readonly lon: number;
  readonly text: string;
  readonly className: string;
}

function midpoint(
  coords: readonly { lat: number; lon: number }[],
): { lat: number; lon: number } | null {
  const legs = coords.slice(1).map((b, i) => distanceM(coords[i] ?? b, b));
  let left = legs.reduce((sum, d) => sum + d, 0) / 2;
  for (const [i, d] of legs.entries()) {
    const a = coords[i];
    const b = coords[i + 1];
    if (!a || !b) break;
    if (left <= d) {
      const f = d > 0 ? left / d : 0;
      return { lat: a.lat + (b.lat - a.lat) * f, lon: a.lon + (b.lon - a.lon) * f };
    }
    left -= d;
  }
  return coords[0] ?? null;
}

export function createMapViewFactory(stage: StageConfig): MapViewFactory {
  const generations = new WeakMap<HTMLElement, number>();
  return async (container, options) => {
    const generation = (generations.get(container) ?? 0) + 1;
    generations.set(container, generation);
    const [{ Map: MapClass, setWorkerUrl }, { default: workerUrl }] = await Promise.all([
      import('maplibre-gl'),
      import('maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url'),
      import('maplibre-gl/dist/maplibre-gl.css'),
    ]);
    if (generations.get(container) !== generation) {
      throw new Error('Map view was replaced');
    }
    // MapLibre finds its worker next to its own module, which Vite's bundling moves.
    // Vite's worker URL keeps spaces from the workspace path; MapLibre needs a valid URL.
    setWorkerUrl(encodeURI(workerUrl));
    container.replaceChildren();
    const canvasBox = document.createElement('div');
    canvasBox.className = 'map-canvas';
    const labelBox = document.createElement('div');
    labelBox.className = 'map-labels';
    container.append(canvasBox, labelBox);

    const amazon = stage.mapKey ? amazonStyleUrl(stage, stage.mapKey) : null;
    const map: MapLibreMap = new MapClass({
      container: canvasBox,
      style: amazon ?? tileRoadStyle(),
      center: [77.03, 28.07],
      zoom: 13,
      attributionControl: { compact: true },
      pitchWithRotate: false,
      fadeDuration: 0,
      canvasContextAttributes: { preserveDrawingBuffer: true },
    });

    let usingTileRoads = amazon === null;
    let roads: TraceWays | null = null;
    let scene: MapScene | null = null;
    let labels: MapLabels | null = null;
    let following = true;
    let placedOnce = false;
    let followListener: (f: boolean) => void = () => undefined;
    const labelEls = new Map<string, HTMLElement>();
    let labelList: Label[] = [];

    const source = (id: string): DataSource | undefined => map.getSource<DataSource>(id);

    const setFollowing = (next: boolean) => {
      if (following === next) return;
      following = next;
      followListener(next);
    };

    const placeLabels = () => {
      for (const label of labelList) {
        const el = labelEls.get(label.key);
        if (!el) continue;
        const p = map.project([label.lon, label.lat]);
        el.style.transform = `translate(${Math.round(p.x)}px, ${Math.round(p.y)}px) translate(-50%, -140%)`;
      }
    };

    const renderLabels = () => {
      if (!scene || !labels) return;
      const t = labels;
      const next: Label[] = [
        ...scene.hazards.map((h) => ({
          key: `h-${h.ref}`,
          lat: h.lat,
          lon: h.lon,
          text: t.word(h.kind),
          className: `map-label hazard ${h.lvl.toLowerCase()}`,
        })),
        ...scene.queues.flatMap((q) => {
          const mid = midpoint(q.coords);
          return mid
            ? [
                {
                  key: `q-${q.ref}`,
                  ...mid,
                  text: t.metres(q.lengthM),
                  className: 'map-label queue',
                },
              ]
            : [];
        }),
        ...scene.zones.flatMap((z) => {
          const end = z.coords.at(-1);
          return end
            ? [
                {
                  key: `z-${z.ref}`,
                  ...end,
                  text: t.brakeHere,
                  className: `map-label brake ${z.lvl.toLowerCase()}`,
                },
              ]
            : [];
        }),
      ];
      const keep = new Set(next.map((l) => l.key));
      for (const [key, el] of labelEls) {
        if (!keep.has(key)) {
          el.remove();
          labelEls.delete(key);
        }
      }
      for (const label of next) {
        let el = labelEls.get(label.key);
        if (!el) {
          el = document.createElement('span');
          labelBox.append(el);
          labelEls.set(label.key, el);
        }
        el.className = label.className;
        el.textContent = label.text;
      }
      labelList = next;
      placeLabels();
    };

    const follow = (jump: boolean, zoom: number = map.getZoom()) => {
      const me = scene?.me;
      if (!me) return;
      const center: [number, number] = [me.lon, me.lat];
      const camera = {
        center,
        bearing: me.headingDeg ?? map.getBearing(),
        pitch: FOLLOW_PITCH,
        zoom,
      };
      if (jump || options.reduceMotion) map.jumpTo(camera);
      else map.easeTo({ ...camera, duration: 900 });
    };

    const pushData = () => {
      if (usingTileRoads && roads) void source('k-roads')?.setData(roadsCollection(roads));
      if (!scene || !source('k-me')) return;
      void source('k-zones')?.setData({
        type: 'FeatureCollection',
        features: scene.zones.map((z) => lineFeature(z.coords, { lvl: z.lvl })),
      });
      void source('k-queues')?.setData({
        type: 'FeatureCollection',
        features: scene.queues.map((q) => lineFeature(q.coords, { lvl: q.lvl })),
      });
      void source('k-hazards')?.setData({
        type: 'FeatureCollection',
        features: scene.hazards.map((h) => pointFeature(h, { lvl: h.lvl })),
      });
      void source('k-me')?.setData({
        type: 'FeatureCollection',
        features: scene.me ? [pointFeature(scene.me, { heading: scene.me.headingDeg ?? 0 })] : [],
      });
      renderLabels();
      if (!placedOnce && scene.me) {
        placedOnce = true;
        follow(true, FOLLOW_ZOOM);
      } else if (following) {
        follow(false);
      }
    };

    const addKohra = () => {
      for (const id of SOURCES) {
        if (!map.getSource(id)) {
          map.addSource(id, { type: 'geojson', data: EMPTY, lineMetrics: id === 'k-zones' });
        }
      }
      if (!map.hasImage('k-me')) {
        const img = arrowImage();
        if (img) map.addImage('k-me', img, { pixelRatio: 2 });
      }
      for (const layer of kohraLayers()) {
        if (!map.getLayer(layer.id)) map.addLayer(layer);
      }
      pushData();
    };

    map.on('style.load', addKohra);
    map.on('move', placeLabels);
    map.on('dragstart', () => setFollowing(false));
    let loaded = false;
    let destroyed = false;
    map.on('error', () => {
      if (usingTileRoads || loaded) return;
      usingTileRoads = true;
      map.setStyle(tileRoadStyle());
    });
    map.on('load', () => {
      loaded = true;
    });
    map.resize();

    return {
      setRoads(ways) {
        if (ways === roads) return;
        roads = ways;
        pushData();
      },
      setScene(next, text) {
        scene = next;
        labels = text;
        pushData();
      },
      recenter() {
        setFollowing(true);
        follow(false, FOLLOW_ZOOM);
      },
      onFollowChange(listener) {
        followListener = listener;
      },
      resize() {
        map.resize();
        placeLabels();
      },
      destroy() {
        if (destroyed) return;
        destroyed = true;
        try {
          map.remove();
        } catch {
          // Strict Mode can destroy a map after its container was cleared.
        }
        canvasBox.remove();
        labelBox.remove();
      },
    };
  };
}
