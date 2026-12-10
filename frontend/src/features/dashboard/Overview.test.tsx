import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { components } from '../../types/api';
import { DispatchResults } from './DispatchResults';
import { OrderTrend, TrendBody } from './OrderTrend';
import { OverviewMetrics } from './Overview';

const now = '2026-12-10T14:00:00Z';
const summary = {
  active_order_count: 81,
  pending_order_count: 9,
  average_eta_seconds: null,
  available_rider_count: 0,
  busy_rider_count: 25,
  offline_rider_count: 0,
  open_store_count: 3,
  busy_store_count: 1,
  delayed_order_count: 2,
  sla_at_risk_order_count: 6,
  sla_within_order_count: 73,
  orders_per_hour: 54,
  rider_utilization_percent: 100,
  last_updated_at: now,
  data_mode: 'simulation',
} satisfies components['schemas']['DashboardSummaryResponse'];

describe('Overview data', () => {
  it('uses a loading state and keeps the range controls available', () => {
    const html = renderToStaticMarkup(<OrderTrend />);
    expect(html).toContain('Loading order trend…');
    expect(html).toContain('Trend range');
  });

  it('distinguishes zero order buckets from an API error', () => {
    const data = {
      points: [{ bucket_at: now, order_count: 0, within_sla_order_count: 0 }],
      last_updated_at: now,
      data_mode: 'simulation',
    } as const;
    expect(
      renderToStaticMarkup(
        <TrendBody range="6h" data={{ ...data, points: [...data.points] }} />,
      ),
    ).toContain('No orders in this range.');
    const error = renderToStaticMarkup(
      <TrendBody range="6h" error="Trend failed" />,
    );
    expect(error).toContain('role="alert">Trend failed');
    expect(error).not.toContain('No orders in this range');
  });

  it('renders live counts and signed changes between returned snapshots', () => {
    const previous = {
      ...summary,
      active_order_count: 79,
      available_rider_count: 4,
    };
    const html = renderToStaticMarkup(
      <OverviewMetrics data={summary} previous={previous} />,
    );
    expect(html).toContain('>81</strong>');
    expect(html).toContain('>0</strong>');
    expect(html).toContain('>+2</span>');
    expect(html).toContain('>-4</span>');
    expect(renderToStaticMarkup(<OverviewMetrics />)).not.toContain(
      '>0</strong>',
    );
  });

  it('renders the API decision message and zero batch savings', () => {
    const plan = {
      dispatch_plan_id: 'test-plan',
      created_at: now,
      is_simulated: true,
      planning_window_seconds: 20,
      unassigned_order_ids: [],
      unassigned_orders: [],
      assignments: [
        {
          batch_id: 'batch',
          rider_id: 'rider',
          route_plan_id: 'route',
          store_id: 'store',
          order_ids: ['one', 'two'],
          estimated_distance_meters: 100,
          estimated_delivery_time_seconds: 25,
          predicted_eta_at: now,
          decision_reasons: [
            {
              code: 'BATCH_SAVINGS',
              message: 'Estimated shared fulfillment savings in seconds.',
              value: 0,
            },
          ],
        },
      ],
    } satisfies components['schemas']['DispatchPlan'];
    const html = renderToStaticMarkup(
      <DispatchResults plan={plan} pending={false} error="" />,
    );
    expect(html).toContain('Estimated shared fulfillment savings in seconds.');
    expect(html).toContain('>0 s</span>');
  });
});
