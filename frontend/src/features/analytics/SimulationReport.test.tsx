import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { components } from '../../types/api';
import { SimulationReport } from './SimulationReport';

const report: components['schemas']['SimulationAnalyticsResponse'] = {
  run: {
    id: 'run',
    scenario: null,
    status: 'running',
    mode: 'optimized',
    algorithm_version: 'test',
    routing_mode: 'local_graph',
    created_at: '2026-12-12T10:00:00Z',
    started_at: '2026-12-12T10:00:00Z',
    ended_at: null,
    progress_percent: 25,
    elapsed_seconds: 1800,
    kpi_summary: null,
    live_metrics: {
      active_order_count: 1,
      pending_order_count: 0,
      available_rider_count: 2,
      busy_rider_count: 1,
      on_break_rider_count: 0,
      offline_rider_count: 0,
      rider_utilization_percent: 50,
      delivered_order_count: 2,
      delayed_order_count: 0,
      average_delivery_time_seconds: 480,
      on_time_delivery_percent: 100,
    },
  },
  activity: {
    elapsed_seconds: 1800,
    order_counts: { delivered: 2, out_for_delivery: 1 },
    delivered_unit_count: 3,
    reassigned_delivered_order_count: 1,
    gross_sales_inr: 178,
    average_order_value_inr: 89,
    buckets: [],
    stores: [
      {
        store_id: 'store',
        name: 'Bengaluru Dark Store 1',
        current_load: 1,
        load_capacity: 3,
        stock_out_sku_count: 2,
        delivered_order_count: 2,
        active_order_count: 1,
        reassigned_in_count: 1,
        reassigned_out_count: 0,
        rider_overload_count: 0,
      },
    ],
  },
};

describe('Simulation analytics report', () => {
  it('renders the live KPIs, store breakdown, and simulated sales', () => {
    const markup = renderToStaticMarkup(<SimulationReport report={report} comparison={null} />);
    expect(markup).toContain('8 min');
    expect(markup).toContain('100%');
    expect(markup).toContain('₹178');
    expect(markup).toContain('Bengaluru Dark Store 1');
    expect(markup).toContain('Simulation summary');
  });

  it('uses rider utilization when a run has no priced catalog', () => {
    const markup = renderToStaticMarkup(
      <SimulationReport
        report={{ ...report, activity: null }}
        comparison={null}
      />,
    );
    expect(markup).toContain('Rider utilization');
    expect(markup).not.toContain('Simulated gross sales');
  });
});
