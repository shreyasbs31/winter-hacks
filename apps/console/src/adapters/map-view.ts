import type { AlertLevel, LatLon, StageConfig } from '@kohra/core/contracts';
import type {
  AddLayerObject,
  ExpressionSpecification,
  Map as MapLibreMap,
  MapMouseEvent,
  Source,
  StyleSpecification,
} from 'maplibre-gl';
import type { BBox } from './geohash';
import { DEFAULT_CENTER } from './geohash';
import type { ConsoleRoad, ConsoleScene } from '../model/scene';

export interface MapViewHandle {
  setRoads(roads: readonly ConsoleRoad[]): void;
  setScene(scene: ConsoleScene): void;
  setPendingSnap(pos: LatLon | null, headings: readonly number[]): void;
  onClick(listener: (pos: LatLon) => void): void;
  onMove(listener: (bbox: BBox) => void): void;
  bbox(): BBox;
  fitBBox(bbox: BBox): void;
  resize(): void;
  destroy(): void;
}

export type MapViewFactory = (container: HTMLElement) => Promise<MapViewHandle>;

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
const LEVEL_RGB: Readonly<Record<AlertLevel, string>> = {
  AMBER: '247, 181, 0',
  RED: '255, 77, 94',
  RED_PLUS: '255, 45, 85',
};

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
        paint: { 'line-color': '#1a2144', 'line-width': roadWidth(1.5) },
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
            '#d5dcff',
            ['primary', 'secondary'],
            '#aeb6e0',
            '#8b93c4',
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
  return [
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
      id: 'k-cluster-halo',
      type: 'circle',
      source: 'k-clusters',
      paint: { 'circle-radius': 18, 'circle-color': levelColor, 'circle-opacity': 0.25 },
    },
    {
      id: 'k-cluster',
      type: 'circle',
      source: 'k-clusters',
      paint: {
        'circle-radius': 8,
        'circle-color': levelColor,
        'circle-stroke-width': ['match', ['get', 'lvl'], 'RED_PLUS', 3, 2],
        'circle-stroke-color': ['match', ['get', 'lvl'], 'RED_PLUS', '#ffffff', '#0b0e1f'],
      },
    },
    {
      id: 'k-incident',
      type: 'circle',
      source: 'k-incidents',
      paint: {
        'circle-radius': 7,
        'circle-color': [
          'match',
          ['get', 'status'],
          'CONFIRMED',
          '#ff4d5e',
          'UNCONFIRMED',
          '#f7b500',
          '#8b93b8',
        ],
        'circle-stroke-width': 2,
        'circle-stroke-color': '#ffffff',
      },
    },
    {
      id: 'k-team',
      type: 'circle',
      source: 'k-teams',
      paint: {
        'circle-radius': 9,
        'circle-color': '#7c5cff',
        'circle-stroke-width': 2,
        'circle-stroke-color': '#ffffff',
      },
    },
    {
      id: 'k-sim',
      type: 'circle',
      source: 'k-sim',
      paint: {
        'circle-radius': 4,
        'circle-color': ['match', ['get', 'kohra'], 1, '#45e39a', '#8b93b8'],
        'circle-stroke-width': 1,
        'circle-stroke-color': '#0b0e1f',
      },
    },
    {
      id: 'k-snap',
      type: 'circle',
      source: 'k-snap',
      paint: {
        'circle-radius': 8,
        'circle-color': '#b9c6ff',
        'circle-stroke-width': 2,
        'circle-stroke-color': '#ffffff',
      },
    },
    {
      id: 'k-arrows',
      type: 'symbol',
      source: 'k-arrows',
      layout: {
        'icon-image': 'k-arrow',
        'icon-rotate': ['get', 'heading'],
        'icon-rotation-alignment': 'map',
        'icon-allow-overlap': true,
        'icon-ignore-placement': true,
        'icon-offset': [0, -18],
      },
    },
  ];
}

function arrowImage(): ImageData | null {
  const size = 64;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.beginPath();
  ctx.moveTo(32, 6);
  ctx.lineTo(50, 52);
  ctx.lineTo(32, 40);
  ctx.lineTo(14, 52);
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

function roadsCollection(roads: readonly ConsoleRoad[]): FeatureCollection {
  return {
    type: 'FeatureCollection',
    features: roads.map((road) => lineFeature(road.points, { cls: road.cls })),
  };
}

function readBBox(map: MapLibreMap): BBox {
  const bounds = map.getBounds();
  return {
    minLon: bounds.getWest(),
    minLat: bounds.getSouth(),
    maxLon: bounds.getEast(),
    maxLat: bounds.getNorth(),
  };
}

const SOURCES: readonly string[] = [
  'k-queues',
  'k-clusters',
  'k-incidents',
  'k-teams',
  'k-sim',
  'k-snap',
  'k-arrows',
];

export function createMapViewFactory(stage: StageConfig): MapViewFactory {
  const generations = new WeakMap<HTMLElement, number>();
  return async (container) => {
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
      center: [DEFAULT_CENTER.lon, DEFAULT_CENTER.lat],
      zoom: 14,
      attributionControl: { compact: false },
      pitchWithRotate: false,
      fadeDuration: 0,
      canvasContextAttributes: { preserveDrawingBuffer: true },
    });

    let usingTileRoads = amazon === null;
    let roads: readonly ConsoleRoad[] = [];
    let scene: ConsoleScene | null = null;
    let snap: LatLon | null = null;
    let headings: readonly number[] = [];
    let clickListener: (pos: LatLon) => void = () => undefined;
    let moveListener: (bbox: BBox) => void = () => undefined;
    const labelEls = new Map<string, HTMLElement>();

    const source = (id: string): DataSource | undefined => map.getSource<DataSource>(id);

    const placeLabels = () => {
      for (const el of labelEls.values()) {
        const lat = Number(el.dataset['lat']);
        const lon = Number(el.dataset['lon']);
        if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
        const p = map.project([lon, lat]);
        el.style.transform = `translate(${Math.round(p.x)}px, ${Math.round(p.y)}px) translate(-50%, -140%)`;
      }
    };

    const renderLabels = () => {
      if (!scene) return;
      const next = [
        ...scene.queues.map((queue) => {
          const mid = queue.coords[Math.floor(queue.coords.length / 2)] ?? queue.coords[0];
          return {
            key: `q-${queue.id}`,
            lat: mid?.lat ?? 0,
            lon: mid?.lon ?? 0,
            text: `${Math.round(queue.lengthM)} m · ${queue.ageS}s`,
            className: 'map-label queue',
          };
        }),
        ...scene.vehicles.map((vehicle) => ({
          key: `v-${vehicle.key}`,
          lat: vehicle.lat,
          lon: vehicle.lon,
          text: 'SIMULATED',
          className: 'map-label simulated',
        })),
      ];
      const keep = new Set(next.map((label) => label.key));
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
        el.dataset['lat'] = String(label.lat);
        el.dataset['lon'] = String(label.lon);
      }
      placeLabels();
    };

    const pushData = () => {
      if (usingTileRoads) void source('k-roads')?.setData(roadsCollection(roads));
      if (!scene || !source('k-clusters')) return;
      void source('k-queues')?.setData({
        type: 'FeatureCollection',
        features: scene.queues.map((queue) => lineFeature(queue.coords, { lvl: queue.lvl })),
      });
      void source('k-clusters')?.setData({
        type: 'FeatureCollection',
        features: scene.clusters.map((cluster) => pointFeature(cluster, { lvl: cluster.lvl })),
      });
      void source('k-incidents')?.setData({
        type: 'FeatureCollection',
        features: scene.incidents.map((incident) =>
          pointFeature(incident, { status: incident.status }),
        ),
      });
      void source('k-teams')?.setData({
        type: 'FeatureCollection',
        features: scene.teams.map((team) => pointFeature(team, { id: team.id })),
      });
      void source('k-sim')?.setData({
        type: 'FeatureCollection',
        features: scene.vehicles.map((vehicle) =>
          pointFeature(vehicle, { kohra: vehicle.kohra ? 1 : 0 }),
        ),
      });
      void source('k-snap')?.setData({
        type: 'FeatureCollection',
        features: snap ? [pointFeature(snap, { id: 'snap' })] : [],
      });
      void source('k-arrows')?.setData({
        type: 'FeatureCollection',
        features:
          snap === null
            ? []
            : headings.map((heading, index) =>
                pointFeature(snap ?? { lat: 0, lon: 0 }, { heading, index }),
              ),
      });
      renderLabels();
    };

    const addKohra = () => {
      if (usingTileRoads && !map.getSource('k-roads')) {
        map.addSource('k-roads', { type: 'geojson', data: EMPTY });
        for (const layer of tileRoadStyle().layers) {
          if (layer.id !== 'k-bg' && !map.getLayer(layer.id)) map.addLayer(layer);
        }
      }
      for (const id of SOURCES) {
        if (!map.getSource(id)) map.addSource(id, { type: 'geojson', data: EMPTY });
      }
      if (!map.hasImage('k-arrow')) {
        const img = arrowImage();
        if (img) map.addImage('k-arrow', img, { pixelRatio: 2 });
      }
      for (const layer of kohraLayers()) {
        if (!map.getLayer(layer.id)) map.addLayer(layer);
      }
      pushData();
    };

    map.on('style.load', addKohra);
    map.on('move', () => {
      placeLabels();
    });
    map.on('moveend', () => moveListener(readBBox(map)));
    map.on('click', (event: MapMouseEvent) => {
      clickListener({ lat: event.lngLat.lat, lon: event.lngLat.lng });
    });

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
      setRoads(next) {
        roads = next;
        pushData();
      },
      setScene(next) {
        scene = next;
        pushData();
      },
      setPendingSnap(pos, nextHeadings) {
        snap = pos;
        headings = nextHeadings;
        pushData();
      },
      onClick(listener) {
        clickListener = listener;
      },
      onMove(listener) {
        moveListener = listener;
      },
      bbox() {
        return readBBox(map);
      },
      fitBBox(bbox) {
        const apply = () => {
          if (destroyed) return;
          map.resize();
          map.fitBounds(
            [
              [bbox.minLon, bbox.minLat],
              [bbox.maxLon, bbox.maxLat],
            ],
            { padding: 24, duration: 0, maxZoom: 12 },
          );
        };
        // map.loaded() goes false while GeoJSON roads are updating, and 'load' does not fire again.
        if (loaded) apply();
        else map.once('load', apply);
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
