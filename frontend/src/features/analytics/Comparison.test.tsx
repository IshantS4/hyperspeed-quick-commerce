import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { components } from '../../types/api';
import { ComparisonResults } from './Comparison';

const kpi = {
  average_delivery_time_minutes: 18.2,
  average_delivery_time_seconds: 1092,
  cost_per_order_inr: 23.45,
  decision_latency_max_seconds: 0.009,
  decision_latency_p50_seconds: 0.004,
  decision_latency_p95_seconds: 0.007,
  delayed_order_count: 7,
  delivered_order_count: 30,
  eta_mae_minutes: null,
  eta_mae_seconds: null,
  on_time_delivery_percent: 76.6667,
  orders_per_rider_hour: 0,
  outstanding_sla_breach_order_count: 0,
  recorded_at: '2026-12-10T14:00:00Z',
  rider_utilization_percent: 50,
  total_distance_km: 13,
  total_distance_meters: 13000,
  undelivered_order_count: 4,
} satisfies components['schemas']['KpiSnapshot'];
const comparison = {
  baseline_run_id: 'baseline',
  optimized_run_id: 'optimized',
  baseline: kpi,
  optimized: { ...kpi, cost_per_order_inr: 21.75, delivered_order_count: 33 },
  delta_percent: { cost_per_order_inr: -7.25, eta_mae_minutes: null },
  matched_deliveries: {
    delivered_order_count: 28,
    eta_order_count: 0,
    baseline: {
      average_delivery_time_minutes: 19.1,
      on_time_delivery_percent: 75,
      eta_mae_minutes: null,
    },
    optimized: {
      average_delivery_time_minutes: 21.2,
      on_time_delivery_percent: 81,
      eta_mae_minutes: null,
    },
    delta_percent: { on_time_delivery_percent: 8 },
  },
} satisfies components['schemas']['AnalyticsComparisonResponse'];

describe('Analytics comparison', () => {
  it('distinguishes loading, empty and failed requests', () => {
    expect(renderToStaticMarkup(<ComparisonResults loading />)).toContain(
      'Loading comparison…',
    );
    expect(
      renderToStaticMarkup(<ComparisonResults loading={false} />),
    ).toContain('Select a completed baseline and optimized run');
    expect(
      renderToStaticMarkup(
        <ComparisonResults
          loading={false}
          error="Runs have different inputs"
        />,
      ),
    ).toContain('role="alert">Runs have different inputs');
  });

  it('renders full and paired samples, preserves zeros, and leaves missing metrics unavailable', () => {
    const html = renderToStaticMarkup(
      <ComparisonResults data={comparison} loading={false} />,
    );
    for (const value of [
      'SIMULATION',
      'Extra Orders Fulfilled',
      '>+3</strong>',
      '₹1.70',
      '4 ms',
      '-7.3%',
      'Delivery Estimate Error',
      'undelivered',
      '₹23.45',
      '₹21.75',
      '0 orders/h',
      '0.004 s',
      '-7.25%',
      '19.1 min',
      '21.2 min',
      '+8%',
      '28</span> shared deliveries',
      '0</span> shared ETA samples',
      'No samples available.',
      'role="tooltip"',
    ]) {
      expect(html).toContain(value);
    }
    expect(html).not.toMatch(/\bpassed\b/i);
  });

  it('uses paired time for the verdict and reports a regression as negative savings', () => {
    const html = renderToStaticMarkup(
      <ComparisonResults
        loading={false}
        data={{
          ...comparison,
          delta_percent: {
            average_delivery_time_minutes: -5,
            orders_per_rider_hour: 6,
          },
          matched_deliveries: {
            ...comparison.matched_deliveries,
            delta_percent: { average_delivery_time_minutes: 10 },
          },
        }}
      />,
    );
    expect(html).toContain('Faster Delivery (Paired)');
    expect(html).toContain('data-sentiment="negative">-10%</strong>');
    expect(html).toContain('data-sentiment="positive">+6%</strong>');
    expect(html.match(/aria-label="KPI formula"/g)).toHaveLength(10);
  });

  it('reports absent paired results for legacy runs', () => {
    const html = renderToStaticMarkup(
      <ComparisonResults
        data={{ ...comparison, matched_deliveries: null }}
        loading={false}
      />,
    );
    expect(html).toContain('Paired delivery metrics are unavailable');
  });
});
