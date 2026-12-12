import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import { filterMapByZone, LiveMap } from './LiveMap';
import { buildDemandFeatures, buildMapFeatures, hasTomTomMapKey } from './MapCanvas';
import type { components } from '../../types/api';

type Order = components['schemas']['Order'];

function mapOrder(
  id: string,
  zone: string,
  location: Order['customer_location'],
  status: Order['status'] = 'placed',
): Order {
  return {
    id,
    order_code: id,
    status,
    priority: 'normal',
    is_simulated: true,
    customer_location: location,
    delivery_address_label: zone,
    items: [],
    assigned_store_id: null,
    assigned_rider_id: null,
    batch_id: null,
    route_plan_id: null,
    delivered_at: null,
    placed_at: '',
    sla_deadline_at: '',
    predicted_eta_at: null,
    eta_seconds: null,
    eta_status: 'pending',
  };
}

describe('Live Map', () => {
  it('renders the Bengaluru map, zone filter and independent traffic controls', () => {
    const markup = renderToStaticMarkup(
      <MemoryRouter>
        <LiveMap />
      </MemoryRouter>,
    );
    expect(markup).toContain('TomTom operations map centered on Bengaluru');
    expect(markup).toContain('All zones');
    expect(markup).toContain('role="switch" aria-checked="true"');
    expect(markup).toContain('Demand heatmap');
    expect(markup).toContain('Geogrids');
    expect(markup.match(/role="switch" aria-checked="true"/g)).toHaveLength(2);
    expect(markup).toContain('Toggle TomTom traffic flow');
    expect(markup).toContain('Toggle TomTom traffic incidents');
    expect(markup).toContain(
      'Road routes use backend geometry; synthetic routes remain clearly approximate.',
    );
    expect(markup).toContain('aria-pressed="false"');
    if (hasTomTomMapKey) {
      expect(markup).toContain('Loading TomTom map');
    } else {
      expect(markup).toContain('TomTom map needs a browser key');
      expect(markup).not.toContain('Loading live operations');
    }
  });

  it('filters backend orders, routes and grid memberships by the selected zone', () => {
    const point = { latitude: 12.9, longitude: 77.5 };
    const data: Parameters<typeof buildMapFeatures>[0] = {
      data_mode: 'simulation',
      last_updated_at: '2026-12-10T10:00:00Z',
      stores: ['store', 'east', 'south'].map((id) => ({
        id,
        name: id,
        store_code: id,
        location: point,
        status: 'open',
        current_load: 0,
        load_capacity: 4,
        created_at: '',
        updated_at: '',
        is_simulated: true,
      })),
      riders: [],
      orders: [mapOrder('one', 'Zone A', point), mapOrder('two', 'Zone B', point)],
      routes: [
        {
          id: 'route',
          order_ids: ['one'],
          stops: [
            {
              sequence: 2,
              stop_type: 'delivery',
              order_id: 'one',
              location: { latitude: 13, longitude: 77.6 },
              estimated_arrival_at: '',
            },
            {
              sequence: 1,
              stop_type: 'pickup',
              order_id: 'one',
              location: point,
              estimated_arrival_at: '',
            },
          ],
          store_id: 'store',
          rider_id: 'rider',
          created_at: '',
          routing_mode: 'local_graph',
          solver_status: 'feasible',
          total_distance_meters: 0,
          total_duration_seconds: 0,
        },
      ],
      service_areas: Array.from({ length: 3 }, (_, index) => ({
        store_id: ['store', 'east', 'south'][index]!,
        order_ids: index === 0 ? ['one'] : index === 1 ? ['two'] : [],
        rings: [[point, { latitude: 13, longitude: 77.5 },
          { latitude: 12.95, longitude: 77.55 }, { latitude: 12.94, longitude: 77.6 }, point]],
      })),
      geo_grid_cells: [1, 2].map((grid_x) => ({
        grid_x,
        grid_y: 0,
        cell_id: String(grid_x),
        center_latitude: point.latitude,
        center_longitude: point.longitude,
        southwest: point,
        northeast: point,
        cell_size_meters: 500,
        order_ids: [grid_x === 1 ? 'one' : 'two'],
        store_ids: [],
        rider_ids: [],
      })),
    };

    expect(filterMapByZone(data, '')).toBe(data);
    const filtered = filterMapByZone(data, 'store');
    expect(filtered?.orders.map((row) => row.id)).toEqual(['one']);
    expect(filtered?.routes.map((row) => row.id)).toEqual(['route']);
    expect(filtered?.geo_grid_cells.map((row) => row.cell_id)).toEqual(['1']);
    expect(filtered?.stores).toHaveLength(3);

    const features = buildMapFeatures(filtered, true);
    const route = features.features.find(
      (feature) => feature.properties.kind === 'route',
    );
    expect(route?.geometry).toEqual({
      type: 'LineString',
      coordinates: [
        [point.longitude, point.latitude],
        [77.6, 13],
      ],
    });
    expect(data.service_areas).toHaveLength(3);
    expect(buildMapFeatures(data, true).features.filter(
      (feature) => feature.properties.kind === 'service-area',
    )).toHaveLength(3);
    expect(buildMapFeatures(data, false).features.some(
      (feature) => feature.geometry.type === 'Polygon',
    )).toBe(false);
    expect(features.features.filter((feature) => feature.geometry.type === 'Polygon').map(
      (feature) => feature.properties.selectionId,
    )).toEqual(['store', 'east', 'south']);
  });

  it('weights warmer areas by the number of orders placed there', () => {
    const location = { latitude: 12.9, longitude: 77.5 };
    const features = buildDemandFeatures([
      { cell_id: 'quieter', location, order_count: 2 },
      { cell_id: 'busier', location: { ...location, longitude: 77.6 }, order_count: 8 },
    ]).features;
    expect(features.map((feature) => feature.properties.weight)).toEqual([0.25, 1]);
    expect(features[0]?.geometry.coordinates).toEqual([77.5, 12.9]);
  });

  it('keeps simulated riders on road bends and removes delivered orders', () => {
    const start = { latitude: 12, longitude: 77 };
    const corner = { latitude: 12, longitude: 77.01 };
    const end = { latitude: 12.01, longitude: 77.01 };
    const rider = (
      id: string,
      location: Order['customer_location'],
      status: components['schemas']['Rider']['status'] = 'on_delivery',
    ): components['schemas']['Rider'] => ({
      id,
      rider_code: id,
      name: id,
      current_location: location,
      status,
      heading_degrees: null,
      current_order_count: 1,
      max_order_capacity: 1,
      on_shift_since: '',
      break_due_at: '',
      workload_seconds_today: 0,
      is_simulated: true,
    });
    const data: Parameters<typeof buildMapFeatures>[0] = {
      data_mode: 'simulation',
      last_updated_at: '',
      stores: [],
      riders: [
        rider('on-road', end),
        rider('unverified', start),
        rider('parked', start, 'available'),
      ],
      orders: [
        mapOrder('active', 'Zone A', end, 'out_for_delivery'),
        mapOrder('done', 'Zone A', start, 'delivered'),
      ],
      routes: [],
      geo_grid_cells: [],
      rider_road_legs: {
        'on-road': {
          leg_id: 'first',
          geometry: [start, corner, end],
          progress_percent: 75,
        },
      },
    };

    const features = buildMapFeatures(data, false, true).features;
    expect(features.map((feature) => feature.properties.selectionId)).toEqual([
      'on-road',
      'parked',
      'active',
    ]);
    const marker = features[0]!;
    expect(marker.geometry.type).toBe('Point');
    if (marker.geometry.type === 'Point') {
      expect(marker.geometry.coordinates[0]).toBeCloseTo(corner.longitude);
      expect(marker.geometry.coordinates[1]).toBeCloseTo(12.005);
    }
    expect(marker.properties.heading).toBeCloseTo(0);
  });
});
