import { it, expect, vi, afterEach } from 'vitest';
import type { Run, Order } from '../../api/pairedArenaApi';
import { currentBattle } from '../../state/ArenaContext';
import {
  groupOrders,
  towerOrders,
  resolveFocus,
  focusInput,
} from './towerOrders';
import type { Source } from './towerSources';

const location = { longitude: 77.52, latitude: 12.91 };
const pending = {
  id: 'first',
  status: 'placed',
  customer_location: location,
  is_simulated: true,
  placed_at: '2026-01-01T00:50:00Z',
} as Order;
const delivered = {
  ...pending,
  id: 'second',
  status: 'delivered',
  assigned_store_id: 'store',
  assigned_rider_id: 'rider',
  delivered_at: '2026-01-01T00:59:00Z',
  route_plan_id: 'route',
} as Order;
const source = {
  cutoff: Date.parse('2026-01-01T01:00:00Z'),
  run: {
    status: 'completed',
    scenario: { simulation_day_seconds: 3600, riders: [], stores: [] },
  },
  data: {
    orders: [pending, delivered, { ...delivered, id: 'third' }],
    routes: [],
    stores: [
      {
        id: 'far',
        is_simulated: true,
        location: { ...location, longitude: 77.9 },
      },
      {
        id: 'store',
        name: 'Dark Store',
        is_simulated: true,
        location: { ...location, longitude: 77.53 },
      },
    ],
    riders: [],
  },
} as unknown as Source;

afterEach(() => vi.unstubAllGlobals());
it('prioritizes active pairs, then the latest completed pair', () => {
  const quick = {
    optimizedRun: { created_at: '2026-01-02', status: 'completed' } as Run,
  };
  const full = {
    baselineRun: { created_at: '2026-01-01', status: 'running' } as Run,
  };
  expect(currentBattle(quick, full)).toBe(full);
  full.baselineRun.status = 'completed';
  expect(currentBattle(full, quick)).toBe(quick);
  expect(currentBattle({}, {})).toBeUndefined();
});
it('starts with assigned orders, counts multi-stop members and uses delivery time', () => {
  const rows = towerOrders(source);
  const { active, visible, card, batched } = groupOrders(rows);
  expect(active).toBe('Assigned');
  expect(visible).toHaveLength(2);
  expect(card?.order.id).toBe('second');
  expect(card?.time).toBe('9.0 min');
  expect(batched).toBe(2);
  expect(groupOrders(rows.slice(0, 1)).active).toBe('All');
});
it('keeps a selected ID when the other policy did not assign it and uses only the nearest store for diagnosis', async () => {
  const fetch = vi.fn();
  vi.stubGlobal('fetch', fetch);
  const { card, active } = groupOrders(towerOrders(source), undefined, 'first');
  expect(active).toBe('Unassigned');
  expect(card?.explanation).toContain('near end');
  expect(await resolveFocus(focusInput(card!, source))).toMatchObject({
    diagnostic: true,
    storeId: 'store',
  });
  expect(fetch).not.toHaveBeenCalled();
});
it('pins the customer to the road endpoint without mutating the snapshot', async () => {
  const snapped = [77.5201, 12.9102];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) =>
      Response.json(
        url.includes('tomtom')
          ? {}
          : {
              routes: [
                { geometry: { coordinates: [[77.53, 12.91], snapped] } },
              ],
            },
      ),
    ),
  );
  const card = groupOrders(towerOrders(source)).card!;
  expect((await resolveFocus(focusInput(card, source))).customer).toEqual(
    snapped,
  );
  expect(card.order.customer_location.longitude).toBe(77.52);
});
