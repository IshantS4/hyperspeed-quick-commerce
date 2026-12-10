import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { requestErrorDescription } from '../../app/ui';
import type { components } from '../../types/api';
import { DispatchResults } from './DispatchResults';
import { OrderTrend, TrendBody } from './OrderTrend';
import {
  DemandHeatmap,
  FleetUtilization,
  getDemandBuckets,
  OverviewMetrics,
} from './Overview';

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
  it('groups returned order timestamps by Bengaluru weekday and daypart', () => {
    const buckets = getDemandBuckets([
      { placed_at: '2026-12-10T18:12:00Z' },
      { placed_at: '2026-12-10T18:15:00Z' },
      { placed_at: '2026-12-10T18:32:00Z' },
    ]);

    expect(buckets[3]?.[3]).toBe(2);
    expect(buckets[0]?.[4]).toBe(1);
    expect(buckets.flat().reduce((sum, value) => sum + value, 0)).toBe(3);
  });

  it('uses a loading state and keeps the range controls available', () => {
    const html = renderToStaticMarkup(<OrderTrend />);
    expect(html).toContain('Loading order trend');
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
    ).toContain('No orders in this range');
    const error = renderToStaticMarkup(
      <TrendBody range="6h" error="Trend failed" />,
    );
    expect(error).toContain('role="alert"');
    expect(error).toContain('Trend failed');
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
    expect(html).toContain('aria-label="81">81</span>');
    expect(html).toContain('aria-label="0">0</span>');
    expect(html).toContain('>+2</span>');
    expect(html).toContain('>-4</span>');
    expect(renderToStaticMarkup(<OverviewMetrics />)).not.toContain(
      '>0</strong>',
    );
  });

  it('keeps open stores and SLA risk on white KPI surfaces', () => {
    const html = renderToStaticMarkup(<OverviewMetrics data={summary} />);
    const toneBeforeTitle = (title: string) => {
      const titleIndex = html.indexOf(`<h2>${title}</h2>`);
      const cardIndex = html.lastIndexOf(
        '<section class="overview-metric"',
        titleIndex,
      );
      return html.slice(cardIndex, titleIndex);
    };

    expect(toneBeforeTitle('Open stores')).toContain('data-tone="white"');
    expect(toneBeforeTitle('SLA at risk')).toContain('data-tone="white"');
  });

  it('exposes snapshot-backed KPI breakdowns as hover and focus tooltips', () => {
    const html = renderToStaticMarkup(<OverviewMetrics data={summary} />);
    expect(html).toContain(
      'aria-describedby="metric-tooltip-active_order_count"',
    );
    expect(html).toContain('role="tooltip"');
    expect(html).toContain('Pending assignment');
    expect(html).toContain('At risk');
    expect(html).toContain('Breached');
    expect(html).toContain('Updated 10 Dec 2026');
  });

  it('uses the backend utilization metric and leaves missing data unavailable', () => {
    const available = renderToStaticMarkup(
      <MemoryRouter>
        <FleetUtilization data={summary} />
      </MemoryRouter>,
    );
    expect(available).toContain('100%');
    expect(available).toContain('Available');

    const unavailable = renderToStaticMarkup(
      <MemoryRouter>
        <FleetUtilization
          data={{ ...summary, rider_utilization_percent: null }}
        />
      </MemoryRouter>,
    );
    expect(unavailable).toContain('Rider utilization unavailable');
    expect(unavailable).toContain('Utilization is not available');
    expect(unavailable).not.toContain('0%');
  });

  it('keeps the daypart grid intact while order data loads', () => {
    const html = renderToStaticMarkup(<DemandHeatmap />);
    expect(html).toContain('Loading order activity');
    expect(html).toContain('Order counts by weekday and six-hour local time bucket');
    expect(html).toContain('Thursday, 18–24: 0 orders');
    expect(html.match(/class="demand-cell"/g)).toHaveLength(28);
  });

  it('explains unavailable API connections without showing browser fetch text', () => {
    const message = requestErrorDescription('Failed to fetch', 'orders');
    expect(message).toContain('operations service could not be reached');
    expect(message).toContain('orders will refresh automatically');
    expect(message).not.toContain('Failed to fetch');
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
