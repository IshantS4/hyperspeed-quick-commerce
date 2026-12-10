import { useEffect, useRef, useState } from 'react';
import type { LatLngTuple, Map as LeafletMap } from 'leaflet';
import type { components, operations } from '../../types/api';
import 'leaflet/dist/leaflet.css';

type MapData = components['schemas']['MapOperationsResponse'];
type Coordinate = components['schemas']['Coordinate'];
export type Viewport = NonNullable<
  operations['get_map_operations_api_v1_map_operations_get']['parameters']['query']
>;
export type MapSelection = {
  kind: 'store' | 'rider' | 'order' | 'route' | 'cell';
  id: string;
};

const BENGALURU: LatLngTuple = [12.9716, 77.5946];
const point = ({ latitude, longitude }: Coordinate): LatLngTuple => [
  latitude,
  longitude,
];

type Leaflet = typeof import('leaflet');
type MapInstance = { map: LeafletMap; leaflet: Leaflet };

function getViewport(map: LeafletMap): Viewport {
  const bounds = map.getBounds();
  const fullWidth = bounds.getEast() - bounds.getWest() >= 360;
  return {
    south: Math.max(-90, bounds.getSouth()),
    north: Math.min(90, bounds.getNorth()),
    west: fullWidth ? -180 : bounds.getSouthWest().wrap().lng,
    east: fullWidth ? 180 : bounds.getNorthEast().wrap().lng,
    zoom: map.getZoom(),
  };
}

export function MapCanvas({
  data,
  grid,
  focus,
  onSelect,
  onViewport,
}: {
  data: MapData | undefined;
  grid: boolean;
  focus: Coordinate | undefined;
  onSelect: (selection: MapSelection) => void;
  onViewport: (viewport: Viewport) => void;
}) {
  const container = useRef<HTMLDivElement>(null);
  const [instance, setInstance] = useState<MapInstance>();
  const [tiles, setTiles] = useState<'loading' | 'ready' | 'offline'>(
    'loading',
  );

  useEffect(() => {
    let stopped = false;
    let map: LeafletMap | undefined;
    let observer: ResizeObserver | undefined;
    let tileDeadline: ReturnType<typeof setTimeout> | undefined;
    void import('leaflet')
      .then((leaflet) => {
        if (stopped || !container.current) return;
        const L = leaflet.default ?? leaflet;
        const current = L.map(container.current, {
          preferCanvas: true,
          minZoom: 3,
          zoomControl: false,
        }).setView(BENGALURU, 13);
        map = current;
        current.attributionControl.setPrefix(false);
        L.control.zoom({ position: 'bottomright' }).addTo(current);
        L.control
          .scale({ imperial: false, position: 'bottomleft' })
          .addTo(current);
        const layer = L.tileLayer(
          'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
          {
            attribution:
              '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
            maxZoom: 19,
          },
        );
        let successful = false;
        layer.on('loading', () => {
          successful = false;
          clearTimeout(tileDeadline);
          tileDeadline = setTimeout(() => {
            if (!successful) setTiles('offline');
          }, 5000);
        });
        layer.on('tileload', () => {
          successful = true;
          setTiles('ready');
        });
        layer.on('load', () => {
          clearTimeout(tileDeadline);
          if (!successful) setTiles('offline');
        });
        layer.addTo(current);
        const publish = () => onViewport(getViewport(current));
        current.on('moveend', publish);
        observer = new ResizeObserver(() =>
          current.invalidateSize({ debounceMoveend: true }),
        );
        observer.observe(container.current);
        publish();
        setInstance({ map: current, leaflet: L });
      })
      .catch(() => {
        if (!stopped) setTiles('offline');
      });
    return () => {
      stopped = true;
      clearTimeout(tileDeadline);
      observer?.disconnect();
      map?.remove();
    };
  }, [onViewport]);

  const focusLatitude = focus?.latitude;
  const focusLongitude = focus?.longitude;
  useEffect(() => {
    if (
      instance &&
      focusLatitude !== undefined &&
      focusLongitude !== undefined
    ) {
      instance.map.setView(
        [focusLatitude, focusLongitude],
        instance.map.getZoom(),
        { animate: false },
      );
    }
  }, [instance, focusLatitude, focusLongitude]);

  useEffect(() => {
    if (!instance || !data) return;
    const { map, leaflet: L } = instance;
    const layers = L.layerGroup().addTo(map);
    const marker = (
      kind: 'store' | 'rider' | 'order',
      id: string,
      location: Coordinate,
      name: string,
    ) => {
      const entry = L.marker(point(location), {
        title: name,
        icon: L.divIcon({
          className: `map-pin map-pin-${kind}`,
          iconSize: [15, 15],
          iconAnchor: [7, 14],
        }),
      })
        .on('click', () => onSelect({ kind, id }))
        .addTo(layers);
      entry.getElement()?.setAttribute('aria-label', name);
    };
    if (grid)
      data.geo_grid_cells.forEach((cell) => {
        L.rectangle([point(cell.southwest), point(cell.northeast)], {
          color: '#40d6a1',
          weight: 1,
          fillOpacity: 0.09,
        })
          .on('click', () => onSelect({ kind: 'cell', id: cell.cell_id }))
          .addTo(layers);
      });
    data.routes.forEach((route) => {
      const stops = [...route.stops].sort((a, b) => a.sequence - b.sequence);
      L.polyline(
        stops.map((stop) => point(stop.location)),
        {
          color: '#40d6a1',
          weight: 3,
          opacity: 0.86,
          dashArray: '4 7',
        },
      )
        .on('click', () => onSelect({ kind: 'route', id: route.id }))
        .addTo(layers);
    });
    data.stores.forEach((store) =>
      marker('store', store.id, store.location, store.name),
    );
    data.riders.forEach((rider) =>
      marker('rider', rider.id, rider.current_location, rider.name),
    );
    data.orders.forEach((order) =>
      marker('order', order.id, order.customer_location, order.order_code),
    );
    return () => {
      layers.remove();
    };
  }, [instance, data, grid, onSelect]);

  return (
    <div className="map-panel" data-tiles={tiles}>
      <div
        ref={container}
        className="map-canvas"
        role="region"
        aria-label="Operations map centered on Bengaluru"
      />
      <span className="map-mode" data-mode={data?.data_mode ?? 'loading'}>
        <i aria-hidden="true" />
        {data?.data_mode === 'live'
          ? 'LIVE'
          : data?.data_mode === 'simulation'
            ? 'SIMULATION'
            : data?.data_mode === 'degraded'
              ? 'DEGRADED'
              : 'CONNECTING'}
      </span>
      {tiles !== 'ready' && (
        <span className="tile-status pill" role="status">
          {tiles === 'offline' ? 'Offline base map' : 'Loading base map…'}
        </span>
      )}
    </div>
  );
}
