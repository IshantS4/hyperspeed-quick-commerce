import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import { filterMapByZone, LiveMap } from './LiveMap';
import type { components } from '../../types/api';

describe('Live Map', () => {
  it('renders the Bengaluru canvas, zone filter, Geo-Grid toggle and base map status', () => {
    const markup = renderToStaticMarkup(
      <MemoryRouter>
        <LiveMap />
      </MemoryRouter>,
    );
    expect(markup).toContain('Operations map centered on Bengaluru');
    expect(markup).toContain('All zones');
    expect(markup).toContain('Geo-Grid');
    expect(markup).toContain('aria-pressed="false"');
    expect(markup).toContain('Loading base map');
  });

  it('filters backend orders, routes and grid memberships by the selected zone', () => {
    const point = { latitude: 12.9, longitude: 77.5 };
    const order = (
      id: string,
      zone: string,
    ): components['schemas']['Order'] => ({
      id,
      order_code: id,
      status: 'placed',
      priority: 'normal',
      is_simulated: true,
      customer_location: point,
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
    });
    const data: components['schemas']['MapOperationsResponse'] = {
      data_mode: 'simulation',
      last_updated_at: '2026-12-10T10:00:00Z',
      stores: [],
      riders: [],
      orders: [order('one', 'Zone A'), order('two', 'Zone B')],
      routes: [
        {
          id: 'route',
          order_ids: ['one'],
          stops: [],
          store_id: 'store',
          rider_id: 'rider',
          created_at: '',
          routing_mode: 'local_graph',
          solver_status: 'feasible',
          total_distance_meters: 0,
          total_duration_seconds: 0,
        },
      ],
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
    const filtered = filterMapByZone(data, 'Zone A');
    expect(filtered?.orders.map((row) => row.id)).toEqual(['one']);
    expect(filtered?.routes.map((row) => row.id)).toEqual(['route']);
    expect(filtered?.geo_grid_cells.map((row) => row.cell_id)).toEqual(['1']);
  });
});
