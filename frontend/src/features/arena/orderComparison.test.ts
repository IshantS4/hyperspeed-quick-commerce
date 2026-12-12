import { expect, it } from 'vitest';
import type { Order, Run } from '../../api/pairedArenaApi';
import { cutoffReason, compareRows, pairOrders } from './orderComparison';
import { totalGenerated } from '../analytics/GeneratedTotal';

const at = (minutes: number) => new Date(minutes * 60000).toISOString();
function order(id: string, minutes?: number) {
  return {
    id,
    placed_at: at(0),
    status: minutes ? 'delivered' : 'placed',
    delivered_at: minutes ? at(minutes) : null,
    customer_location: { longitude: 77.6, latitude: 12.9 },
  } as Order;
}
it('ranks rescues before faster deliveries, then shared deliveries, baseline only and both failed', () => {
  const rows = pairOrders(
    [
      order('both'),
      order('slow', 4),
      order('base', 6),
      order('fast', 7),
      order('rescue'),
    ],
    [
      order('both'),
      order('rescue', 7),
      order('base'),
      order('fast', 3),
      order('slow', 5),
    ],
  ).sort(compareRows);
  expect(rows.map((r) => r.id)).toEqual([
    'rescue',
    'fast',
    'slow',
    'base',
    'both',
  ]);
  expect(rows.filter((r) => r.win).map((r) => r.id)).toEqual([
    'rescue',
    'fast',
  ]);
  expect(rows.filter((r) => r.bothFailed).map((r) => r.id)).toEqual(['both']);
  expect(pairOrders([order('absent')], [])[0]?.bothFailed).toBe(false);
});
it('detects multi-order routes and carries the preceding drop-off across the entire next batch', () => {
  const trip = (id: string, route_plan_id: string, time: number) => ({
    ...order(id, time),
    assigned_rider_id: 'r',
    route_plan_id,
  });
  const batch = [
    trip('a', 'shared', 10),
    trip('b', 'shared', 12),
    trip('c', 'first', 5),
  ];
  const rows = pairOrders([], batch);
  expect(rows.map((r) => r.b?.batched)).toEqual([true, true, false]);
  expect(rows.map((r) => r.b?.previous)).toEqual([
    [77.6, 12.9],
    [77.6, 12.9],
    undefined,
  ]);
});
it('uses simulation time, distinguishing near-cutoff arrivals from observed disruptions and unknown causes', () => {
  const run = {
    scenario: { simulation_day_seconds: 3600 },
    disruptions: [
      {
        disruption_type: 'rain',
        starts_at_seconds: 0,
        duration_seconds: 300,
        adaptations: [],
      },
    ],
  } as unknown as Run;
  const end = Date.parse(at(60));
  expect(cutoffReason(order('a'), run, end)).toContain('rain active in run');
  expect(
    cutoffReason({ ...order('b'), placed_at: at(47) }, run, end),
  ).toContain('60-min window');
  expect(
    cutoffReason({ ...order('b'), status: 'out_for_delivery' }, run, end),
  ).toContain('In transit');
  expect(
    cutoffReason({ ...order('c'), placed_at: at(20) }, run, end),
  ).toContain('No rejection reason');
  expect(
    totalGenerated({
      delivered_order_count: 732,
      undelivered_order_count: 318,
    }),
  ).toBe(1050);
});
