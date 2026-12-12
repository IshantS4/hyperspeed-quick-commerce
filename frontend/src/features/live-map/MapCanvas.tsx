import { useEffect, useId, useRef, useState } from 'react';
import type { Feature, FeatureCollection, Geometry, Point } from 'geojson';
import type {
  GeoJSONSource,
  Map as MapLibreMap,
  MapLayerMouseEvent,
  Source,
} from 'maplibre-gl';
import { DataState } from '../../app/ui';
import type { components, operations } from '../../types/api';

import { markerIcons } from './markerIcons';

type RoadLeg = components['schemas']['SimulationRiderRoadLeg'];
type MapData = components['schemas']['MapOperationsResponse'] &
  Pick<components['schemas']['SimulationOperationsResponse'], 'rider_road_legs' | 'service_areas'>;
type Coordinate = components['schemas']['Coordinate'];
type DemandCell = components['schemas']['SimulationDemandCell'];
export type Viewport = NonNullable<
  operations['get_map_operations_api_v1_map_operations_get']['parameters']['query']
>;
export type MapSelection = {
  kind: 'store' | 'rider' | 'order' | 'route';
  id: string;
};
export type MapCanvasStatus = 'loading' | 'ready' | 'missing-key' | 'error';

const TOMTOM_API_KEY = import.meta.env.VITE_TOMTOM_MAP_KEY?.trim() ?? '';
export const hasTomTomMapKey = TOMTOM_API_KEY.length > 0;
const SOURCE_ID = 'hyperspeed-operations';
const RIDER_SOURCE_ID = 'hyperspeed-rider-positions';
const RIDER_UPDATE_INTERVAL_MS = 50;
const GRID_FILL_LAYER = 'hyperspeed-grid-fill';
const GRID_LINE_LAYER = 'hyperspeed-grid-line';
const HEAT_SOURCE_ID = 'hyperspeed-demand';
const HEAT_LAYER = 'hyperspeed-demand-heatmap';
const ROUTE_LAYER = 'hyperspeed-route-lines';
const ROUTE_STOP_LAYER = 'hyperspeed-route-stops';
const STORE_LAYER = 'hyperspeed-stores';
const RIDER_LAYER = 'hyperspeed-riders';
const ORDER_LAYER = 'hyperspeed-orders';
const MARKER_LABEL_LAYER = 'hyperspeed-marker-labels';
const POINT_ICONS = [
  { kind: 'store', layer: 'hyperspeed-store-icon', source: SOURCE_ID, anchor: 'center' },
  { kind: 'order', layer: 'hyperspeed-order-icon', source: SOURCE_ID, anchor: 'bottom' },
  { kind: 'rider', layer: 'hyperspeed-rider-icon', source: RIDER_SOURCE_ID, anchor: 'center' },
] as const;
const CLICKABLE_LAYERS = [
  ...POINT_ICONS.map(({ layer }) => layer),
  GRID_FILL_LAYER,
  GRID_LINE_LAYER,
  ROUTE_LAYER,
  ROUTE_STOP_LAYER,
  STORE_LAYER,
  RIDER_LAYER,
  ORDER_LAYER,
];
const BENGALURU_CENTER: [number, number] = [77.5946, 12.9716];
const INITIAL_ZOOM = 13;
const PREVIEW_WIDTH = 1024;
const PREVIEW_HEIGHT = 640;

type FeatureKind =
  'store' | 'rider' | 'order' | 'route' | 'route-stop' | 'service-area';
type MapPosition = [number, number];
type MapFeatureProperties = {
  kind: FeatureKind;
  selectionKind: MapSelection['kind'];
  selectionId: string;
  marker?: string;
  status?: string;
  heading?: number;
};
type MapFeature = Feature<Geometry, MapFeatureProperties>;
type MapFeatureCollection = FeatureCollection<Geometry, MapFeatureProperties>;
type MapRuntime = {
  tomtom: import('@tomtom-org/maps-sdk/map').TomTomMap;
  map: MapLibreMap;
  flow?: import('@tomtom-org/maps-sdk/map').TrafficFlowModule;
  incidents?: import('@tomtom-org/maps-sdk/map').TrafficIncidentsModule;
};

function toPosition({ latitude, longitude }: Coordinate): MapPosition {
  return [longitude, latitude];
}

export function buildDemandFeatures(cells: DemandCell[] = []): FeatureCollection<Point, { weight: number }> {
  const peak = cells.reduce((max, cell) => Math.max(max, cell.order_count), 1);
  return {
    type: 'FeatureCollection',
    features: cells.map((cell) => ({
      type: 'Feature',
      id: cell.cell_id,
      geometry: { type: 'Point', coordinates: toPosition(cell.location) },
      properties: { weight: cell.order_count / peak },
    })),
  };
}

function distanceSquared(a: MapPosition, b: MapPosition): number {
  return (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2;
}

function sampleRoadLeg(path: MapPosition[], progress: number) {
  const lengths = path.slice(1).map((point, index) =>
    Math.sqrt(distanceSquared(path[index]!, point)),
  );
  const total = lengths.reduce((sum, length) => sum + length, 0);
  let remaining = total * progress;
  for (const [index, length] of lengths.entries()) {
    if (length > 0 && remaining <= length) {
      const from = path[index]!;
      const to = path[index + 1]!;
      const dx = to[0] - from[0];
      const dy = to[1] - from[1];
      const ratio = remaining / length;
      return {
        position: [from[0] + dx * ratio, from[1] + dy * ratio] as MapPosition,
        heading: (Math.atan2(dx, dy) * 180 / Math.PI + 360) % 360,
      };
    }
    remaining -= length;
  }
  return { position: path.at(-1)!, heading: 0 };
}

export function buildMapFeatures(
  data: MapData | undefined,
  grid: boolean,
  roadPlayback = false,
): MapFeatureCollection {
  const features: MapFeature[] = [];

  if (grid) {
    data?.service_areas?.forEach((area) => {
      features.push({
        type: 'Feature',
        geometry: {
          type: 'Polygon',
          coordinates: area.rings.map((ring) => ring.map(toPosition)),
        },
        properties: {
          kind: 'service-area',
          selectionKind: 'store',
          selectionId: area.store_id,
        },
      });
    });
  }

  data?.stores.forEach((store) => {
    features.push({
      type: 'Feature',
      geometry: { type: 'Point', coordinates: toPosition(store.location) },
      properties: {
        kind: 'store',
        selectionKind: 'store',
        selectionId: store.id,
        status: store.status,
      },
    });
  });
  data?.riders.forEach((rider) => {
    const leg = data.rider_road_legs?.[rider.id];
    const hasRoad = leg !== undefined && leg.geometry.length >= 2;
    const parked = rider.status === 'available' || rider.status === 'on_break';
    if (roadPlayback && !hasRoad && !parked) return;
    const sample = roadPlayback && hasRoad
      ? sampleRoadLeg(leg.geometry.map(toPosition), leg.progress_percent / 100)
      : undefined;
    features.push({
      type: 'Feature',
      geometry: {
        type: 'Point',
        coordinates: sample?.position ?? toPosition(rider.current_location),
      },
      properties: {
        kind: 'rider',
        selectionKind: 'rider',
        selectionId: rider.id,
        status: rider.status,
        heading: sample?.heading ?? rider.heading_degrees ?? 0,
      },
    });
  });
  const activeOrders = data?.orders.filter(
    (order) => order.status !== 'delivered' && order.status !== 'cancelled',
  ) ?? [];
  const activeOrderIds = new Set(activeOrders.map((order) => order.id));
  activeOrders.slice(0, 120).forEach((order) => {
    features.push({
      type: 'Feature',
      geometry: {
        type: 'Point',
        coordinates: toPosition(order.customer_location),
      },
      properties: {
        kind: 'order',
        selectionKind: 'order',
        selectionId: order.id,
        status: order.status,
      },
    });
  });
  data?.routes.forEach((route) => {
    const stops = [...route.stops].sort((a, b) => a.sequence - b.sequence);
    const coordinates = stops.map((stop) => toPosition(stop.location));
    const geometry =
      roadPlayback
        ? data.rider_road_legs?.[route.rider_id]?.geometry.map(toPosition)
        : route.route_geometry?.map(toPosition) ??
          (coordinates.length > 1 ? coordinates : undefined);
    if (geometry && geometry.length > 1) {
      features.push({
        type: 'Feature',
        geometry: { type: 'LineString', coordinates: geometry },
        properties: {
          kind: 'route',
          selectionKind: 'route',
          selectionId: route.id,
        },
      });
    }
    if (roadPlayback) return;
    stops.forEach((stop) => {
      if (stop.stop_type === 'delivery' && !activeOrderIds.has(stop.order_id ?? '')) return;
      features.push({
        type: 'Feature',
        geometry: { type: 'Point', coordinates: toPosition(stop.location) },
        properties: {
          kind: 'route-stop',
          selectionKind: 'route',
          selectionId: route.id,
          marker: String(stop.sequence),
        },
      });
    });
  });
  return { type: 'FeatureCollection', features };
}

function isGeoJSONSource(source: Source | undefined): source is GeoJSONSource {
  return source?.type === 'geojson';
}

function installLayers(map: MapLibreMap) {
  for (const id of [SOURCE_ID, RIDER_SOURCE_ID, HEAT_SOURCE_ID]) {
    if (!map.getSource(id)) {
      map.addSource(id, { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
    }
  }

  if (!map.getLayer(GRID_FILL_LAYER)) {
    map.addLayer({
      id: GRID_FILL_LAYER,
      type: 'fill',
      source: SOURCE_ID,
      filter: ['==', ['get', 'kind'], 'service-area'],
      paint: { 'fill-color': '#9f60ef', 'fill-opacity': 0.25 },
    });
  }
  if (!map.getLayer(HEAT_LAYER)) {
    map.addLayer({
      id: HEAT_LAYER,
      type: 'heatmap',
      source: HEAT_SOURCE_ID,
      layout: { visibility: 'none' },
      paint: {
        'heatmap-weight': ['get', 'weight'],
        'heatmap-intensity': 1.15,
        'heatmap-radius': ['interpolate', ['exponential', 1.45], ['zoom'], 10, 12, 13, 40, 16, 82],
        'heatmap-opacity': 0.83,
        'heatmap-color': [
          'interpolate', ['linear'], ['heatmap-density'],
          0, 'rgba(37, 52, 181, 0)',
          0.18, '#4259db',
          0.4, '#29c2d7',
          0.62, '#f9d95f',
          0.82, '#fb7e35',
          1, '#f33c32',
        ],
      },
    });
  }
  if (!map.getLayer(GRID_LINE_LAYER)) {
    map.addLayer({
      id: GRID_LINE_LAYER,
      type: 'line',
      source: SOURCE_ID,
      filter: ['==', ['get', 'kind'], 'service-area'],
      paint: {
        'line-color': '#d1a5ff',
        'line-opacity': 0.85,
        'line-width': 1.4,
      },
    });
  }
  if (!map.getLayer(ROUTE_LAYER)) {
    map.addLayer({
      id: ROUTE_LAYER,
      type: 'line',
      source: SOURCE_ID,
      filter: ['==', ['get', 'kind'], 'route'],
      paint: {
        'line-color': '#6de3b8',
        'line-width': 3,
        'line-opacity': 0.82,
        'line-dasharray': [2, 1.6],
      },
    });
  }
  if (!map.getLayer(ROUTE_STOP_LAYER)) {
    map.addLayer({
      id: ROUTE_STOP_LAYER,
      type: 'circle',
      source: SOURCE_ID,
      filter: ['==', ['get', 'kind'], 'route-stop'],
      paint: {
        'circle-color': '#14241d',
        'circle-radius': 8,
        'circle-stroke-color': '#70e4b7',
        'circle-stroke-width': 2,
      },
    });
  }
  if (!map.getLayer(STORE_LAYER)) {
    map.addLayer({
      id: STORE_LAYER,
      type: 'circle',
      source: SOURCE_ID,
      filter: ['==', ['get', 'kind'], 'store'],
      paint: {
        'circle-color': [
          'match',
          ['get', 'status'],
          'busy',
          '#ef9f67',
          'closed',
          '#8c958c',
          '#edbd67',
        ],
        'circle-radius': 10,
        'circle-stroke-color': '#162131',
        'circle-stroke-width': 3,
      },
    });
  }
  if (!map.getLayer(RIDER_LAYER)) {
    map.addLayer({
      id: RIDER_LAYER,
      type: 'circle',
      source: RIDER_SOURCE_ID,
      filter: ['==', ['get', 'kind'], 'rider'],
      paint: {
        'circle-color': [
          'match',
          ['get', 'status'],
          'on_delivery',
          '#ff9a6c',
          'assigned',
          '#68c6ff',
          'on_break',
          '#c2a66b',
          'offline',
          '#7f8c86',
          '#45d5a5',
        ],
        'circle-radius': 7,
        'circle-stroke-color': '#162131',
        'circle-stroke-width': 3,
      },
    });
  }
  if (!map.getLayer(ORDER_LAYER)) {
    map.addLayer({
      id: ORDER_LAYER,
      type: 'circle',
      source: SOURCE_ID,
      filter: ['==', ['get', 'kind'], 'order'],
      paint: {
        'circle-color': [
          'match',
          ['get', 'status'],
          'delivered',
          '#64b68a',
          'out_for_delivery',
          '#ff9a6c',
          'assigned',
          '#68c6ff',
          'picking',
          '#d5b866',
          '#ff9079',
        ],
        'circle-radius': 7,
        'circle-stroke-color': '#162131',
        'circle-stroke-width': 2,
      },
    });
  }
  if (!map.getLayer(MARKER_LABEL_LAYER)) {
    map.addLayer({
      id: MARKER_LABEL_LAYER,
      source: SOURCE_ID,
      type: 'symbol',
      filter: ['has', 'marker'],
      layout: {
        'text-field': ['get', 'marker'],
        'text-size': 9,
        'text-allow-overlap': true,
        'text-ignore-placement': true,
      },
      paint: {
        'text-color': '#132019',
        'text-halo-color': '#f4f4ed',
        'text-halo-width': 0.3,
      },
    });
  }
}

async function installMarkerIcons(map: MapLibreMap, isCurrent: () => boolean) {
  await Promise.allSettled(POINT_ICONS.map(async ({ kind, layer, source, anchor }) => {
    const image = new Image();
    image.src = markerIcons[kind];
    await image.decode();
    if (!isCurrent()) return;

    map.addImage(layer, image, { pixelRatio: 2 });
    map.addLayer({
      id: layer,
      source,
      type: 'symbol',
      filter: ['==', ['get', 'kind'], kind],
      layout: {
        'icon-image': layer,
        'icon-anchor': anchor,
        'icon-allow-overlap': true,
        'icon-ignore-placement': true,
      },
    });
  }));
}

function bindInteractions(
  map: MapLibreMap,
  maplibre: typeof import('maplibre-gl'),
  getData: () => MapData | undefined,
  onSelect: (selection: MapSelection) => void,
): () => void {
  const popup = new maplibre.Popup({
    closeButton: false,
    closeOnClick: false,
    offset: 12,
    className: 'hyperspeed-map-popup',
  });
  const escapeHtml = (value: string) =>
    value.replace(
      /[&<>"']/g,
      (character) =>
        ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#039;' })[
          character
        ]!,
    );
  const describe = (kind: FeatureKind, id: string) => {
    const data = getData();
    if (kind === 'store') {
      const store = data?.stores.find((item) => item.id === id);
      if (!store) return '';
      return `<b>${escapeHtml(store.name)}</b><span>${escapeHtml(store.store_code)} · ${escapeHtml(store.status)}</span><span>Load ${store.current_load} / ${store.load_capacity}</span>`;
    }
    if (kind === 'rider') {
      const rider = data?.riders.find((item) => item.id === id);
      if (!rider) return '';
      const route = data?.routes.find((item) => item.rider_id === id);
      const activeOrders = data?.orders.filter((order) => order.assigned_rider_id === id) ?? [];
      const eta = route?.stops
        .filter((stop) => stop.stop_type === 'delivery')
        .map((stop) => new Date(stop.estimated_arrival_at).getTime())
        .filter((time) => Number.isFinite(time))
        .sort((a, b) => a - b)[0];
      const remaining = rider.is_simulated && data?.data_mode === 'simulation'
        ? Math.min(...activeOrders.flatMap((order) => order.eta_seconds == null ? [] : [order.eta_seconds]))
        : eta == null ? Infinity : (eta - Date.now()) / 1_000;
      const etaMinutes = Number.isFinite(remaining) ? Math.max(0, Math.ceil(remaining / 60)) : null;
      return `<div class="rider-hover-card"><div class="rider-hover-heading"><div><b>${escapeHtml(rider.name)}</b><span>${escapeHtml(rider.rider_code)}</span></div><i>${escapeHtml(rider.status.replaceAll('_', ' '))}</i></div><div class="rider-hover-stats"><span><small>ACTIVE ORDERS</small><strong>${rider.current_order_count}</strong></span><span><small>NEXT DELIVERY</small><strong>${etaMinutes === null ? '—' : `${etaMinutes} min`}</strong></span></div></div>`;
    }
    if (kind === 'order') {
      const order = data?.orders.find((item) => item.id === id);
      if (!order) return '';
      const etaMinutes =
        order.eta_seconds == null
          ? null
          : Math.max(0, Math.ceil(order.eta_seconds / 60));
      return `<b>${escapeHtml(order.order_code)}</b><span>${escapeHtml(order.delivery_address_label)} · ${escapeHtml(order.status)}</span><span>${etaMinutes === null ? 'ETA pending' : `${etaMinutes} min ETA`}</span>`;
    }
    if (kind === 'route') {
      const route = data?.routes.find((item) => item.id === id);
      if (!route) return '';
      return `<b>Route ${escapeHtml(route.id.slice(0, 8))}</b><span>${route.order_ids.length} orders · ${route.stops.length} stops</span><span>${(route.total_distance_meters / 1000).toFixed(1)} km · ${(route.total_duration_seconds / 60).toFixed(0)} min</span>`;
    }
    return '';
  };
  const handleClick = (event: MapLayerMouseEvent) => {
    const properties = event.features?.[0]?.properties;
    if (!properties || typeof properties.selectionId !== 'string') return;
    const kind = properties.selectionKind;
    if (
      kind === 'store' ||
      kind === 'rider' ||
      kind === 'order' ||
      kind === 'route'
    ) {
      onSelect({ kind, id: properties.selectionId });
    }
  };
  const setPointer = () => {
    map.getCanvas().style.cursor = 'pointer';
  };
  const clearPointer = () => {
    map.getCanvas().style.cursor = '';
  };
  const handleLeave = () => {
    popup.remove();
    clearPointer();
  };
  const handleHover = (event: MapLayerMouseEvent) => {
    const properties = event.features?.[0]?.properties;
    if (!properties) {
      popup.remove();
      return;
    }
    const kind = properties.kind === 'service-area' ? 'store' : properties.kind;
    const id = properties.selectionId;
    if (
      (kind === 'store' ||
        kind === 'rider' ||
        kind === 'order' ||
        kind === 'route') &&
      typeof id === 'string'
    ) {
      const content = describe(kind, id);
      if (content) popup.setLngLat(event.lngLat).setHTML(content).addTo(map);
    }
  };
  map.on('click', CLICKABLE_LAYERS, handleClick);
  map.on('mouseenter', CLICKABLE_LAYERS, setPointer);
  map.on('mousemove', CLICKABLE_LAYERS, handleHover);
  map.on('mouseleave', CLICKABLE_LAYERS, handleLeave);
  return () => {
    popup.remove();
    map.off('click', CLICKABLE_LAYERS, handleClick);
    map.off('mouseenter', CLICKABLE_LAYERS, setPointer);
    map.off('mousemove', CLICKABLE_LAYERS, handleHover);
    map.off('mouseleave', CLICKABLE_LAYERS, handleLeave);
    clearPointer();
  };
}

function wrapLongitude(longitude: number): number {
  return ((((longitude + 180) % 360) + 360) % 360) - 180;
}

function getViewport(
  map: import('@tomtom-org/maps-sdk/map').TomTomMap,
): Viewport {
  const [west, south, east, north] = map.getBBox();
  const fullWidth = east - west >= 360;
  return {
    south: Math.max(-90, south),
    north: Math.min(90, north),
    west: fullWidth ? -180 : wrapLongitude(west),
    east: fullWidth ? 180 : wrapLongitude(east),
    zoom: map.mapLibreMap.getZoom(),
  };
}

function getErrorDetails(error: unknown): {
  code?: string;
  apiErrorCode?: string;
  sourceId?: string;
} {
  if (typeof error !== 'object' || error === null) return {};
  const details = error as Record<string, unknown>;
  return {
    code: typeof details.code === 'string' ? details.code : undefined,
    apiErrorCode:
      typeof details.apiErrorCode === 'string'
        ? details.apiErrorCode
        : undefined,
    sourceId:
      typeof details.sourceId === 'string' ? details.sourceId : undefined,
  };
}

function describeMapError(error: unknown): string {
  const { code, apiErrorCode } = getErrorDetails(error);
  if (code === 'WEBGL_UNSUPPORTED') {
    return 'This browser or device does not support WebGL 2, which TomTom Maps requires.';
  }
  if (code === 'WEBGL_CONTEXT_LOST') {
    return 'The browser stopped rendering the map. Reload the page or check the device graphics settings.';
  }
  if (code === 'INVALID_CREDENTIALS') {
    return 'TomTom rejected the configured browser key. Verify that VITE_TOMTOM_MAP_KEY is valid and enabled.';
  }
  if (code === 'INSUFFICIENT_PERMISSIONS') {
    return apiErrorCode === 'InvalidReferer'
      ? 'TomTom refused this site address. Add the current frontend origin to the browser key restrictions.'
      : 'The configured key does not have permission to load the map or traffic layers.';
  }
  if (code === 'NETWORK_NOT_AVAILABLE') {
    return 'TomTom could not be reached. Check the network connection and try again.';
  }
  if (code === 'RATE_LIMITED') {
    return 'TomTom temporarily rate-limited map requests. Wait briefly and try again.';
  }
  if (code === 'STYLE_LOAD_FAILED' || code === 'LIVE_SERVICE_NOT_AVAILABLE') {
    return 'TomTom could not load the map style. Check the key permissions and network connection.';
  }
  return 'TomTom Maps could not be initialized. Check the browser console and key configuration.';
}

function previewPosition([longitude, latitude]: MapPosition): MapPosition {
  const world = 256 * 2 ** INITIAL_ZOOM;
  const mercatorY = (lat: number) => {
    const clamped = Math.max(-85.05, Math.min(85.05, lat)) * Math.PI / 180;
    return Math.asinh(Math.tan(clamped));
  };
  return [
    PREVIEW_WIDTH / 2 + (longitude - BENGALURU_CENTER[0]) * world / 360,
    PREVIEW_HEIGHT / 2 + (mercatorY(BENGALURU_CENTER[1]) - mercatorY(latitude)) * world / (2 * Math.PI),
  ];
}

function MapPreview({
  data,
  grid,
  roadPlayback,
  demandCells,
  streetImage,
}: {
  data: MapData | undefined;
  grid: boolean;
  roadPlayback: boolean;
  demandCells?: DemandCell[];
  streetImage: boolean;
}) {
  const features = buildMapFeatures(data, grid, roadPlayback).features;
  const heat = buildDemandFeatures(demandCells).features;
  const heatId = useId();
  return (
    <svg className="map-preview-markers"
      viewBox={`0 0 ${PREVIEW_WIDTH} ${PREVIEW_HEIGHT}`}
      preserveAspectRatio={streetImage ? 'xMidYMid slice' : 'xMidYMid meet'}
      aria-hidden="true"
    >
      {!!heat.length && (
        <>
          <defs>
            <radialGradient id={heatId}>
              <stop offset="0%" stopColor="#f45135" stopOpacity={0.92} />
              <stop offset="27%" stopColor="#ffc74d" stopOpacity={0.76} />
              <stop offset="65%" stopColor="#3bc3e2" stopOpacity={0.4} />
              <stop offset="100%" stopColor="#4259db" stopOpacity={0} />
            </radialGradient>
          </defs>
          <g data-map-preview-heat>
            {heat.map((cell) => {
              const [x, y] = previewPosition(cell.geometry.coordinates as MapPosition);
              return <circle key={cell.id} cx={x} cy={y} r={40} fill={`url(#${heatId})`}
                opacity={cell.properties.weight} />;
            })}
          </g>
        </>
      )}
      {features.map(({ geometry, properties }) => {
        const { kind, selectionId } = properties;
        if (kind === 'service-area' && geometry.type === 'Polygon') {
          const outline = geometry.coordinates.map((ring) =>
            ring.map((point, index) =>
              `${index === 0 ? 'M' : 'L'}${previewPosition(point as MapPosition).join(',')}`
            ).join(' ') + ' Z'
          ).join(' ');
          return (
            <path key={selectionId} d={outline} fill="#9f60ef" fillOpacity={0.25}
              fillRule="evenodd" stroke="#d1a5ff" strokeOpacity={0.85} strokeWidth={1.4} />
          );
        }
        if (geometry.type !== 'Point' || (kind !== 'store' && kind !== 'rider' && kind !== 'order')) {
          return null;
        }
        const [x, y] = previewPosition(geometry.coordinates as MapPosition);
        return (
          <image
            key={`${kind}-${selectionId}`}
            href={markerIcons[kind]}
            x={x - 20}
            y={y - (kind === 'order' ? 40 : 20)}
            width={40}
            height={40}
          />
        );
      })}
    </svg>
  );
}

export function MapCanvas({
  data,
  grid,
  roadPlayback,
  demandCells,
  showHeatmap,
  archived,
  focus,
  trafficFlow,
  trafficIncidents,
  onSelect,
  onViewport,
  onStatus,
}: {
  data: MapData | undefined;
  grid: boolean;
  roadPlayback: boolean;
  demandCells?: DemandCell[];
  showHeatmap: boolean;
  archived: boolean;
  focus: Coordinate | undefined;
  trafficFlow: boolean;
  trafficIncidents: boolean;
  onSelect: (selection: MapSelection) => void;
  onViewport: (viewport: Viewport) => void;
  onStatus: (status: MapCanvasStatus) => void;
}) {
  const container = useRef<HTMLDivElement>(null);
  const runtime = useRef<MapRuntime | undefined>(undefined);
  const fittedAreaIds = useRef('');
  const displayedRoadLegs = useRef(new Map<string, {
    legId: RoadLeg['leg_id'];
    progress: number;
  }>());
  const riderAnimation = useRef<number | undefined>(undefined);
  const sourceData = useRef(new WeakMap<GeoJSONSource, string>());
  const riderWrite = useRef<Promise<void> | undefined>(undefined);
  const latest = useRef({
    data,
    onSelect,
    onViewport,
    onStatus,
    trafficFlow,
    trafficIncidents,
  });
  latest.current = {
    data,
    onSelect,
    onViewport,
    onStatus,
    trafficFlow,
    trafficIncidents,
  };
  const [status, setStatus] = useState<MapCanvasStatus>(
    hasTomTomMapKey ? 'loading' : 'missing-key',
  );
  const [mapError, setMapError] = useState(
    hasTomTomMapKey
      ? ''
      : 'Add VITE_TOMTOM_MAP_KEY to the repository-root .env file and restart Vite. The backend TOMTOM_API_KEY is not used by the browser map.',
  );
  const [mapWarning, setMapWarning] = useState('');
  const [showPreview, setShowPreview] = useState(false);
  const [previewLoaded, setPreviewLoaded] = useState(false);
  const [retry, setRetry] = useState(0);
  const [trafficError, setTrafficError] = useState('');

  useEffect(() => {
    let stopped = false;
    let tomtom: import('@tomtom-org/maps-sdk/map').TomTomMap | undefined;
    let removeErrorHandler: (() => void) | undefined;
    let unbindMapInteractions: (() => void) | undefined;
    let resizeObserver: ResizeObserver | undefined;
    let moveTimer: number | undefined;
    let mapLoaded = false;
    let previewTimer: number | undefined;
    const onFirstRender = () => {
      mapLoaded = true;
      if (previewTimer !== undefined) window.clearTimeout(previewTimer);
      if (!stopped) setShowPreview(false);
    };

    const updateStatus = (next: MapCanvasStatus) => {
      setStatus(next);
      latest.current.onStatus(next);
    };
    const releaseMap = () => {
      if (moveTimer !== undefined) window.clearTimeout(moveTimer);
      if (riderAnimation.current !== undefined)
        window.cancelAnimationFrame(riderAnimation.current);
      riderAnimation.current = undefined;
      if (previewTimer !== undefined) window.clearTimeout(previewTimer);
      resizeObserver?.disconnect();
      unbindMapInteractions?.();
      unbindMapInteractions = undefined;
      removeErrorHandler?.();
      removeErrorHandler = undefined;
      if (tomtom) {
        tomtom.mapLibreMap.off('moveend', scheduleViewport);
        tomtom.mapLibreMap.remove();
      }
      runtime.current = undefined;
      fittedAreaIds.current = '';
      riderWrite.current = undefined;
      displayedRoadLegs.current.clear();
      tomtom = undefined;
    };
    const reportMapError = (error: unknown) => {
      const [longitude, latitude] = BENGALURU_CENTER;
      latest.current.onViewport({
        west: longitude - 0.09,
        east: longitude + 0.09,
        south: latitude - 0.06,
        north: latitude + 0.06,
        zoom: INITIAL_ZOOM,
      });
      setMapError(describeMapError(error));
      setShowPreview(true);
      updateStatus('error');
    };
    const scheduleViewport = () => {
      if (moveTimer !== undefined) window.clearTimeout(moveTimer);
      moveTimer = window.setTimeout(() => {
        if (!stopped && tomtom) {
          latest.current.onViewport(getViewport(tomtom));
        }
      }, 180);
    };

    const initialize = async () => {
      if (!TOMTOM_API_KEY) {
        updateStatus('missing-key');
        return;
      }
      if (!container.current) return;

      updateStatus('loading');
      setPreviewLoaded(false);
      previewTimer = window.setTimeout(() => {
        if (!stopped && !mapLoaded) setShowPreview(true);
      }, 1800);
      try {
        const [core, sdk, maplibre] = await Promise.all([
          import('@tomtom-org/maps-sdk/core'),
          import('@tomtom-org/maps-sdk/map'),
          import('maplibre-gl'),
        ]);
        if (stopped || !container.current) return;

        core.TomTomConfig.instance.put({
          apiKey: TOMTOM_API_KEY,
          language: 'en-GB',
          geopoliticalView: 'IN',
        });
        tomtom = new sdk.TomTomMap({
          language: 'en-GB',
          geopoliticalView: 'IN',
          style: {
            type: 'standard',
            id: 'streetDark',
            include: ['trafficFlow', 'trafficIncidents'],
          },
          mapLibre: {
            container: container.current,
            center: BENGALURU_CENTER,
            zoom: INITIAL_ZOOM,
          },
        });
        tomtom.mapLibreMap.once('load', onFirstRender);
        latest.current.onViewport(getViewport(tomtom));
        removeErrorHandler = tomtom.addErrorHandler((error) => {
          if (stopped) return;
          const { code, sourceId } = getErrorDetails(error);
          const source = sourceId?.toLowerCase() ?? '';
          if (
            source.includes('traffic') ||
            source.includes('incident') ||
            source.includes('flow')
          ) {
            setTrafficError(
              `Live traffic could not be loaded. ${describeMapError(error)}`,
            );
          } else if (
            code === 'INVALID_CREDENTIALS' ||
            code === 'INSUFFICIENT_PERMISSIONS'
          ) {
            reportMapError(error);
          } else if (code === 'WEBGL_CONTEXT_LOST' || !tomtom?.mapReady) {
            reportMapError(error);
          } else {
            setMapWarning(
              'Some TomTom map resources could not be loaded. Check the network and key permissions.',
            );
          }
        });

        tomtom.mapLibreMap.addControl(
          new maplibre.NavigationControl({ showCompass: false }),
          'bottom-left',
        );
        tomtom.mapLibreMap.addControl(
          new maplibre.ScaleControl({ unit: 'metric' }),
          'bottom-left',
        );

        const instance = tomtom;
        const map = instance.mapLibreMap;
        const initializeOverlays = () => {
          if (stopped || runtime.current) return;
          installLayers(map);
          unbindMapInteractions = bindInteractions(
            map,
            maplibre,
            () => latest.current.data,
            (selection) => latest.current.onSelect(selection),
          );
          const current: MapRuntime = { tomtom: instance, map };
          runtime.current = current;
          void installMarkerIcons(map, () => !stopped);
          setMapError('');
          setMapWarning('');
          updateStatus('ready');
          latest.current.onViewport(getViewport(instance));

          const onTrafficError = (error: unknown) => {
            if (!stopped) setTrafficError(describeMapError(error));
          };
          void sdk.TrafficFlowModule.get(instance, {
            visible: latest.current.trafficFlow,
          }).then((flow) => {
            if (stopped) return;
            current.flow = flow;
            flow.setVisible(latest.current.trafficFlow);
          }).catch(onTrafficError);
          void sdk.TrafficIncidentsModule.get(instance, {
            visible: latest.current.trafficIncidents,
          }).then((incidents) => {
            if (stopped) return;
            current.incidents = incidents;
            incidents.setVisible(latest.current.trafficIncidents);
          }).catch(onTrafficError);
        };
        if (instance.mapReady) {
          initializeOverlays();
        } else {
          map.once('load', initializeOverlays);
        }
        map.on('moveend', scheduleViewport);
        resizeObserver = new ResizeObserver(() => {
          if (!stopped) {
            map.resize();
            scheduleViewport();
          }
        });
        resizeObserver.observe(container.current);
      } catch (error) {
        if (!stopped) {
          reportMapError(error);
          releaseMap();
        }
      }
    };

    void initialize();
    return () => {
      stopped = true;
      releaseMap();
    };
  }, [retry]);

  useEffect(() => {
    const current = runtime.current;
    if (!current) return;
    current.flow?.setVisible(trafficFlow);
    current.incidents?.setVisible(trafficIncidents);
  }, [status, trafficFlow, trafficIncidents]);

  useEffect(() => {
    const map = runtime.current?.map;
    if (!map || status !== 'ready' || !map.getLayer(HEAT_LAYER)) return;
    const source = map.getSource(HEAT_SOURCE_ID);
    if (!isGeoJSONSource(source)) return;
    const features = buildDemandFeatures(demandCells);
    map.setLayoutProperty(HEAT_LAYER, 'visibility', showHeatmap && features.features.length ? 'visible' : 'none');
    const signature = JSON.stringify(features.features);
    if (sourceData.current.get(source) === signature) return;
    sourceData.current.set(source, signature);
    void source.setData(features).catch(() => {
      if (sourceData.current.get(source) === signature) sourceData.current.delete(source);
      if (runtime.current?.map === map) setMapWarning('The demand heatmap could not be updated.');
    });
  }, [demandCells, showHeatmap, status]);

  useEffect(() => {
    const current = runtime.current;
    if (!current || status !== 'ready') return;
    const source = current.map.getSource(SOURCE_ID);
    const riderSource = current.map.getSource(RIDER_SOURCE_ID);
    if (!isGeoJSONSource(source) || !isGeoJSONSource(riderSource)) {
      setMapWarning('The operations markers could not be loaded.');
      return;
    }

    let cancelled = false;
    const updateSource = (target: GeoJSONSource, features: MapFeature[]) => {
      const signature = JSON.stringify(features);
      if (sourceData.current.get(target) === signature) return;
      sourceData.current.set(target, signature);
      return target.setData({ type: 'FeatureCollection', features }).catch(() => {
        if (sourceData.current.get(target) === signature) sourceData.current.delete(target);
        if (!cancelled) setMapWarning('The operations markers could not be updated.');
      });
    };

    const { features } = buildMapFeatures(data, grid, roadPlayback);
    void updateSource(source, features.filter((feature) => feature.properties.kind !== 'rider'));
    const riders = features.filter((feature) => feature.properties.kind === 'rider');
    const previous = displayedRoadLegs.current;
    const displayed = new Map<string, { legId: string; progress: number }>();
    displayedRoadLegs.current = displayed;
    const motions = riders.flatMap((feature) => {
      if (feature.geometry.type !== 'Point') return [];
      const riderId = feature.properties.selectionId;
      const leg = roadPlayback ? data?.rider_road_legs?.[riderId] : undefined;
      if (!leg || leg.geometry.length < 2) return [];
      const target = leg.progress_percent / 100;
      const last = previous.get(riderId);
      const from = last?.legId === leg.leg_id ? Math.min(last.progress, target) : target;
      displayed.set(riderId, { legId: leg.leg_id, progress: from });
      return from < target
        ? [{ feature, riderId, path: leg.geometry.map(toPosition), from, target, legId: leg.leg_id }]
        : [];
    });
    const started = performance.now();
    let lastWrite = -Infinity;
    const drawFrame = (now: number) => {
      riderAnimation.current = undefined;
      if (cancelled) return;
      const progress = motions.length ? Math.min(1, (now - started) / 200) : 1;
      if (riderWrite.current || (progress < 1 && now - lastWrite < RIDER_UPDATE_INTERVAL_MS)) {
        riderAnimation.current = window.requestAnimationFrame(drawFrame);
        return;
      }
      for (const motion of motions) {
        const fraction = motion.from + (motion.target - motion.from) * progress;
        const sample = sampleRoadLeg(motion.path, fraction);
        if (motion.feature.geometry.type === 'Point') {
          motion.feature.geometry.coordinates = sample.position;
          motion.feature.properties.heading = sample.heading;
        }
        displayed.set(motion.riderId, { legId: motion.legId, progress: fraction });
      }
      lastWrite = now;
      const write = updateSource(riderSource, riders);
      riderWrite.current = write;
      void write?.finally(() => {
        if (riderWrite.current === write) riderWrite.current = undefined;
      });
      if (progress < 1) riderAnimation.current = window.requestAnimationFrame(drawFrame);
    };
    drawFrame(started);
    return () => {
      cancelled = true;
      if (riderAnimation.current !== undefined) window.cancelAnimationFrame(riderAnimation.current);
      riderAnimation.current = undefined;
    };
  }, [data, grid, roadPlayback, status]);

  useEffect(() => {
    const map = runtime.current?.map;
    const areas = data?.service_areas;
    if (!map || status !== 'ready' || areas?.length !== 3) return;
    const ids = areas.map((area) => area.store_id).join(',');
    if (fittedAreaIds.current === ids) return;

    let west = Infinity;
    let south = Infinity;
    let east = -Infinity;
    let north = -Infinity;
    for (const area of areas) {
      for (const { longitude, latitude } of area.rings[0] ?? []) {
        west = Math.min(west, longitude);
        east = Math.max(east, longitude);
        south = Math.min(south, latitude);
        north = Math.max(north, latitude);
      }
    }
    if (west === Infinity) return;
    fittedAreaIds.current = ids;
    map.fitBounds([[west, south], [east, north]], {
      padding: 36,
      maxZoom: INITIAL_ZOOM,
      duration: 0,
    });
  }, [data?.service_areas, status]);

  useEffect(() => {
    const current = runtime.current;
    if (
      !current ||
      focus?.latitude === undefined ||
      focus.longitude === undefined
    ) {
      return;
    }
    current.map.easeTo({
      center: [focus.longitude, focus.latitude],
      duration: 550,
    });
  }, [focus?.latitude, focus?.longitude, status]);

  const visibleHeat = showHeatmap ? demandCells : undefined;
  const previewAvailable = status !== 'ready' && Boolean(data?.stores.length || visibleHeat?.length);
  return (
    <div className="map-panel" data-map-status={status}>
      <div
        ref={container}
        className="map-canvas"
        role="region"
        aria-label="TomTom operations map centered on Bengaluru"
      />
      {showPreview && hasTomTomMapKey && (
        <img
          className="map-preview"
          alt="Street map of Bengaluru"
          src={`https://api.tomtom.com/map/1/staticimage?key=${encodeURIComponent(TOMTOM_API_KEY)}&center=${BENGALURU_CENTER.join(',')}&zoom=${INITIAL_ZOOM}&width=${PREVIEW_WIDTH}&height=${PREVIEW_HEIGHT}&style=night&view=IN`}
          onLoad={() => setPreviewLoaded(true)}
          onError={() => setShowPreview(false)}
        />
      )}
      {(previewAvailable || (showPreview && previewLoaded)) && (
        <MapPreview data={data} grid={grid} roadPlayback={roadPlayback} demandCells={visibleHeat}
          streetImage={showPreview && previewLoaded} />
      )}
      {status === 'ready' && (
        <span className="map-mode" data-mode={data?.data_mode ?? 'loading'}>
          <i aria-hidden="true" />
          {archived ? 'SAVED SIMULATION' : data?.data_mode === 'live'
            ? 'LIVE'
            : data?.data_mode === 'simulation'
              ? 'SIMULATION'
              : data?.data_mode === 'degraded'
                ? 'DEGRADED'
                : 'CONNECTING'}
        </span>
      )}
      {status === 'loading' && (
        <span className="map-status pill" role="status">
          Loading TomTom map…
        </span>
      )}
      {(status === 'error' || status === 'missing-key') && (
        <div className={showPreview || previewAvailable ? 'map-status map-preview-error' : 'map-canvas-state'}>
          <DataState
            kind="error"
            title={
              status === 'missing-key'
                ? 'TomTom map needs a browser key'
                : 'TomTom map is unavailable'
            }
            description={
              mapError ||
              'Check the TomTom key configuration and network connection.'
            }
          />
          {status === 'error' && (
            <button type="button" onClick={() => setRetry((value) => value + 1)}>
              Retry map
            </button>
          )}
        </div>
      )}
      {status === 'ready' && mapWarning && (
        <span className="map-alert" role="status">
          {mapWarning}
        </span>
      )}
      {status === 'ready' && trafficError && (
        <span className="map-alert map-alert-traffic" role="status">
          {trafficError}
        </span>
      )}
    </div>
  );
}
