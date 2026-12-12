import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import type { Order, Run } from '../../api/pairedArenaApi';
import { DecisionBreakdown, legStats, timing } from './DecisionBreakdown';
import { pairOrders } from './orderComparison';
import type { Leg } from '../../utils/roadRouting';

const at = (seconds: number) => new Date(seconds * 1000).toISOString();
const run = {
  mode: 'baseline',
  scenario: { simulation_day_seconds: 3600, stores: [] },
  disruptions: [
    {
      disruption_type: 'rain',
      starts_at_seconds: 3200,
      duration_seconds: 200,
      adaptations: [],
    },
    {
      disruption_type: 'demand_surge',
      starts_at_seconds: 3250,
      duration_seconds: 100,
      adaptations: [],
    },
    {
      disruption_type: 'rider_shortage',
      starts_at_seconds: 3000,
      duration_seconds: 250,
      adaptations: [],
    },
  ],
} as unknown as Run;
const end = Date.parse(at(3600));
const placed = {
  id: 'x',
  status: 'placed',
  placed_at: at(3250),
  sla_deadline_at: at(4450),
} as Order;
const delivered = {
  ...placed,
  placed_at: at(0),
  status: 'delivered',
  delivered_at: at(999),
  assigned_store_id: 'store',
  assigned_rider_id: '178d',
  route_plan_id: 'trip',
} as Order;
const leg: Leg = {
  points: [
    [77, 12],
    [77, 12.01],
  ],
  source: 'OSRM',
};
const optimized = { ...run, mode: 'optimized' } as Run;

it('explains pending SLA expiry and the rescued batch using only matching orders', () => {
  const row = pairOrders(
    [
      {
        ...placed,
        placed_at: at(0),
        sla_deadline_at: at(1200),
        status: 'cancelled',
      },
    ],
    [delivered, { ...delivered, id: 'other' }],
    run,
    optimized,
    end,
    end,
  )[0]!;
  const html = renderToStaticMarkup(
    <DecisionBreakdown row={row} baseline={run} optimized={optimized} />,
  );
  expect(html).toContain('still unassigned at its SLA deadline');
  expect(html).toContain('Batched onto Rider #178D (batch of 2 orders)');
  expect(html).toContain('16.65 min');
  expect(html).not.toContain('Store change');
  expect(
    legStats({
      side: row.a!,
      delivery: { ...leg, source: 'Nearest store reference' },
    }),
  ).toMatchObject({
    pickup: 'No rider assigned',
    delivery: expect.stringContaining('not dispatched'),
    total: '—',
  });
});
it('shows a signed comparison for either winner, including exact ties', () => {
  for (const [seconds, expected] of [
    [939, 'Baseline 1 min faster'],
    [1059, 'HyperSpeed 1 min faster'],
    [999, 'Same delivery time'],
  ] as const) {
    const row = pairOrders(
      [{ ...delivered, delivered_at: at(seconds) }],
      [delivered],
    )[0]!;
    const html = renderToStaticMarkup(
      <DecisionBreakdown row={row} baseline={run} optimized={optimized} />,
    );
    expect(html).toContain(expected);
    expect(html).toContain('Same store');
  }
});
it('reports elapsed simulation time and only disruptions active at placement', () => {
  const row = pairOrders([placed], [placed], run, optimized, end, end)[0]!;
  const text = timing(row.a!, run);
  expect(text).toContain('Placed at 54:10 of 60:00 window');
  expect(text).toContain('Rain, Demand surge');
  expect(text).not.toContain('Rider shortage');
  expect(row.a?.reason).not.toContain('Cancelled');
});
it('only adds two road legs for a completed delivery', () => {
  const row = pairOrders(
    [{ ...delivered, status: 'out_for_delivery', delivered_at: null }],
    [delivered],
  )[0]!;
  const replay = { side: row.b!, pickup: leg, delivery: leg };
  expect(legStats(replay)).toEqual({
    pickup: '1.11 km',
    delivery: '1.11 km',
    total: '2.22 km',
  });
  expect(legStats({ ...replay, side: row.a! }).total).toBe('—');
  expect(legStats({ ...replay, pickup: undefined }).total).toBe('—');
  expect(
    legStats({
      ...replay,
      delivery: { ...leg, source: 'Offline direct estimate' },
    }).total,
  ).toBe('—');
});
