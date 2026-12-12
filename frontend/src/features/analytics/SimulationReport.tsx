import { type CSSProperties, type ReactNode } from 'react';
import {
  Banknote,
  Bike,
  Clock3,
  PackageCheck,
  ShieldCheck,
  Store,
  Waypoints,
} from 'lucide-react';
import { label, timestamp } from '../../app/ui';
import type { components } from '../../types/api';
import {
  ActivityHeatmap,
  ActivityTimeline,
  DeliveryShare,
  minutes,
  money,
  quantity,
  recordedBuckets,
  simTime,
} from './ActivityCharts';

type Report = components['schemas']['SimulationAnalyticsResponse'];
type Activity = components['schemas']['SimulationRunActivity'];
type Run = components['schemas']['SimulationRun'];

export function Metric({
  title,
  value,
  detail,
  icon,
  samples = [],
  tone,
}: {
  title: string;
  value: string;
  detail: string;
  icon: ReactNode;
  samples?: number[];
  tone?: string;
}) {
  const peak = Math.max(1, ...samples);
  return (
    <article
      className="analytics-card analytics-metric"
      data-cursor-card="compact"
      data-tone={tone}
    >
      <div className="analytics-metric-title">
        <h2>{title}</h2>
        {icon}
      </div>
      <strong className="analytics-value" key={value}>
        {value}
      </strong>
      <div className="analytics-metric-bottom">
        <span>{detail}</span>
        {samples.length > 1 && (
          <span className="analytics-mini-bars" aria-hidden="true">
            {samples.slice(-9).map((sample, index) => (
              <i
                key={index}
                style={
                  {
                    '--bar-size': `${4 + (sample / peak) * 96}%`,
                  } as CSSProperties
                }
              />
            ))}
          </span>
        )}
      </div>
    </article>
  );
}

export function Performance({
  title,
  coverage,
  description,
  children,
}: {
  title: string;
  coverage: number | null | undefined;
  description: string;
  children: ReactNode;
}) {
  return (
    <section className="analytics-card analytics-performance" data-cursor-card>
      <div
        className="analytics-gauge"
        style={
          { '--gauge-target': `${(coverage ?? 0) * 1.8}deg` } as CSSProperties
        }
      >
        <div className="analytics-gauge-ticks" aria-hidden="true" />
        <div className="analytics-gauge-track" aria-hidden="true" />
        <div className="analytics-gauge-value">
          <strong>{quantity(coverage, '%')}</strong>
          <span>{title}</span>
        </div>
      </div>
      <div className="analytics-performance-copy">
        <h2>Delivery performance</h2>
        <p>{description}</p>
        <dl className="analytics-facts">{children}</dl>
      </div>
    </section>
  );
}

export function Fact({ title, value }: { title: string; value: ReactNode }) {
  return (
    <div>
      <dt>{title}</dt>
      <dd>{value}</dd>
    </div>
  );
}

function StoreReport({ activity }: { activity: Activity }) {
  const hasSales = activity.gross_sales_inr !== null;
  const rerouted = activity.stores.reduce(
    (sum, store) => sum + (store.reassigned_out_count ?? 0),
    0,
  );
  return (
    <section className="analytics-card" data-cursor-card>
      <header className="analytics-card-heading">
        <div>
          <h2>Dark store performance</h2>
          <p>{quantity(rerouted)} orders reassigned across the network</p>
        </div>
        <Store size={20} aria-hidden="true" />
      </header>
      <DeliveryShare stores={activity.stores} />
      <div className="table-scroll analytics-table">
        <table aria-label="Dark store performance">
          <thead>
            <tr>
              <th scope="col">Dark store</th>
              <th scope="col">Delivered</th>
              <th scope="col">Active</th>
              <th scope="col">Load</th>
              <th scope="col">Avg. delivery</th>
              <th scope="col">Within SLA</th>
              <th scope="col">Rerouted in / out</th>
              <th scope="col">Overload alerts</th>
              <th scope="col">Out of stock</th>
              {hasSales && <th scope="col">Gross sales</th>}
            </tr>
          </thead>
          <tbody>
            {activity.stores.map((store) => (
              <tr key={store.store_id}>
                <th scope="row">{store.name}</th>
                <td>{quantity(store.delivered_order_count ?? 0)}</td>
                <td>{quantity(store.active_order_count ?? 0)}</td>
                <td>
                  {store.current_load} / {store.load_capacity}
                </td>
                <td>{minutes(store.average_delivery_time_seconds)}</td>
                <td>{quantity(store.on_time_delivery_percent, '%')}</td>
                <td>
                  {store.reassigned_in_count ?? 0} /{' '}
                  {store.reassigned_out_count ?? 0}
                </td>
                <td>{store.rider_overload_count ?? 0}</td>
                <td>{store.stock_out_sku_count} SKUs</td>
                {hasSales && <td>{money(store.gross_sales_inr)}</td>}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function RunDetails({
  run,
  grossSales,
}: {
  run: Run;
  grossSales?: number | null;
}) {
  const summary = run.kpi_summary;
  const scenario = run.scenario;
  const route = run.routing_mode;
  return (
    <section className="analytics-card" data-cursor-card>
      <header className="analytics-card-heading">
        <div>
          <h2>Simulation summary</h2>
          <p>
            {scenario?.name ?? 'Saved simulation'} ·{' '}
            {scenario?.preset === 'simulation_2'
              ? 'Overflow dispatch'
              : label(run.mode)}
          </p>
        </div>
        <Waypoints size={20} aria-hidden="true" />
      </header>
      <dl className="analytics-facts analytics-summary-facts">
        <Fact
          title="Elapsed simulation time"
          value={`${simTime(run.elapsed_seconds ?? 0)} / ${scenario ? simTime(scenario.simulation_day_seconds) : '—'}`}
        />
        <Fact
          title="Run progress"
          value={quantity(run.progress_percent, '%')}
        />
        <Fact
          title="Fleet and stores"
          value={
            scenario
              ? `${scenario.rider_count} riders · ${scenario.store_count} stores`
              : '—'
          }
        />
        <Fact title="Routing mode" value={route ? label(route) : '—'} />
        <Fact
          title="Total road distance"
          value={quantity(summary?.total_distance_km, ' km')}
        />
        <Fact
          title="Cost per delivery"
          value={money(summary?.cost_per_order_inr)}
        />
        <Fact
          title="Orders per rider-hour"
          value={quantity(summary?.orders_per_rider_hour)}
        />
        <Fact
          title="Rider utilization"
          value={quantity(
            run.live_metrics?.rider_utilization_percent ??
              summary?.rider_utilization_percent,
            '%',
          )}
        />
        <Fact
          title="Average ETA error"
          value={minutes(summary?.eta_mae_seconds)}
        />
        <Fact
          title="Dispatch latency (p95)"
          value={
            summary?.decision_latency_p95_seconds == null
              ? '—'
              : quantity(summary.decision_latency_p95_seconds * 1000, ' ms')
          }
        />
        <Fact title="Seed" value={scenario?.random_seed ?? '—'} />
        <Fact title="Started (IST)" value={timestamp(run.started_at)} />
      </dl>
      {grossSales != null && (
        <p className="analytics-footnote">
          Simulated sales use demo product prices for delivered units. Amounts
          exclude taxes, fees and discounts.
        </p>
      )}
      {!!run.disruptions?.length && (
        <details className="analytics-events">
          <summary>
            {run.disruptions.length} disruption{' '}
            {run.disruptions.length === 1 ? 'event' : 'events'}
          </summary>
          <ul>
            {run.disruptions.map((event) => (
              <li key={event.id}>
                <strong>
                  {label(event.disruption_type)} ·{' '}
                  {simTime(event.starts_at_seconds ?? 0)}
                </strong>
                <span>{event.action_taken}</span>
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}

export function SimulationReport({
  report,
  comparison,
}: {
  report: Report;
  comparison: ReactNode;
}) {
  const { run, activity } = report;
  const latest = run.kpi_summary;
  const live = run.live_metrics;
  const delivered =
    activity?.order_counts.delivered ??
    live?.delivered_order_count ??
    latest?.delivered_order_count;
  const placed = activity
    ? Object.values(activity.order_counts).reduce(
        (total, count) => total + count,
        0,
      )
    : undefined;
  const active =
    activity && placed != null
      ? placed -
        (activity.order_counts.delivered ?? 0) -
        (activity.order_counts.cancelled ?? 0)
      : live?.active_order_count;
  const onTime =
    live?.on_time_delivery_percent ?? latest?.on_time_delivery_percent;
  const deliveryTime =
    live?.average_delivery_time_seconds ??
    latest?.average_delivery_time_seconds;
  const grossSales = activity?.gross_sales_inr;
  const buckets = activity ? recordedBuckets(activity) : [];
  return (
    <>
      <div className="analytics-metric-grid">
        <Metric
          title={placed == null ? 'Orders delivered' : 'Orders received'}
          value={quantity(placed ?? delivered)}
          detail={
            delivered == null
              ? 'Waiting for orders'
              : `${quantity(delivered)} delivered`
          }
          icon={<PackageCheck size={19} />}
          tone="ink"
          samples={buckets.map((bucket) => bucket.placed_order_count ?? 0)}
        />
        <Metric
          title="Average delivery time"
          value={minutes(deliveryTime)}
          icon={<Clock3 size={19} />}
          detail="Placement to delivery"
          samples={buckets.map(
            (bucket) => bucket.average_delivery_time_seconds ?? 0,
          )}
        />
        <Metric
          title="Delivered within SLA"
          value={quantity(onTime, '%')}
          icon={<ShieldCheck size={19} />}
          detail={
            run.scenario
              ? `${minutes(run.scenario.optimization_config.order_sla_seconds)} delivery target`
              : 'Promised delivery time'
          }
          tone="mint"
        />
        {grossSales == null ? (
          <Metric
            title="Rider utilization"
            value={quantity(
              live?.rider_utilization_percent ??
                latest?.rider_utilization_percent,
              '%',
            )}
            detail="Working time as a share of available time"
            icon={<Bike size={19} />}
            tone="lavender"
          />
        ) : (
          <Metric
            title="Simulated gross sales"
            value={money(grossSales)}
            detail={`${quantity(activity?.delivered_unit_count)} units delivered`}
            icon={<Banknote size={19} />}
            tone="lavender"
            samples={buckets.map((bucket) => bucket.gross_sales_inr ?? 0)}
          />
        )}
      </div>
      <Performance
        title="Within SLA"
        coverage={onTime}
        description="Share of delivered orders that arrived by their promised deadline."
      >
        <Fact title="Delivered" value={quantity(delivered)} />
        <Fact title="Active" value={quantity(active)} />
        <Fact
          title="Delivered late"
          value={quantity(
            live?.delayed_order_count ?? latest?.delayed_order_count,
          )}
        />
        {activity && (
          <Fact
            title="Cancelled"
            value={quantity(activity.order_counts.cancelled ?? 0)}
          />
        )}
        {run.scenario?.preset === 'simulation_2' && activity && (
          <Fact
            title="Delivered after rerouting"
            value={quantity(activity.reassigned_delivered_order_count ?? 0)}
          />
        )}
        {live && (
          <Fact
            title="Riders working"
            value={quantity(live.busy_rider_count)}
          />
        )}
        {grossSales != null && (
          <Fact
            title="Average order value"
            value={money(activity?.average_order_value_inr)}
          />
        )}
      </Performance>
      {run.scenario?.preset !== 'simulation_2' && comparison}
      {activity && (
        <>
          <ActivityTimeline activity={activity} />
          <ActivityHeatmap activity={activity} />
          <StoreReport activity={activity} />
        </>
      )}
      {run.scenario?.preset === 'simulation_2' && comparison}
      {!activity && run.status === 'completed' && (
        <p className="analytics-card analytics-empty">
          This saved run has a KPI summary. Time-window and dark store
          breakdowns are available on new runs.
        </p>
      )}
      <RunDetails run={run} grossSales={grossSales} />
    </>
  );
}
