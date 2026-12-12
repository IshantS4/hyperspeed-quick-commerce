import { GeneratedTotal } from './GeneratedTotal';
import { formatMetricDelta } from '../../utils/displayLabels';
import { motion, useReducedMotion } from 'motion/react';
import { useId, useState } from 'react';
import { Info } from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
  type TooltipContentProps,
} from 'recharts';
import { requestErrorDescription } from '../../app/ui';
import type { components } from '../../types/api';

type Comparison = components['schemas']['AnalyticsComparisonResponse'];
type Kpi = components['schemas']['KpiSnapshot'];
const number = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 2 });
const sample = new Intl.NumberFormat('en-IN');
const signs = new Intl.NumberFormat('en-IN', {
  maximumFractionDigits: 4,
  signDisplay: 'exceptZero',
});
const money = new Intl.NumberFormat('en-IN', {
  style: 'currency',
  currency: 'INR',
});

const matchedMetrics = [
  {
    key: 'average_delivery_time_minutes',
    title: 'Average delivery time',
    unit: 'min',
    formula:
      'Mean elapsed time from order placement to delivery for completed orders.',
  },
  {
    key: 'on_time_delivery_percent',
    title: 'On-time delivery',
    unit: '%',
    formula:
      'Orders delivered by their SLA deadline divided by completed orders, multiplied by 100. Undelivered orders are excluded.',
  },
  {
    key: 'eta_mae_minutes',
    title: 'Delivery Estimate Error',
    unit: 'min',
    formula:
      'Mean absolute difference between the first ETA and actual delivery time, for completed orders with a first ETA.',
  },
] as const;
const fullMetrics = [
  matchedMetrics[0],
  matchedMetrics[1],
  {
    key: 'cost_per_order_inr',
    title: 'Cost per order',
    unit: 'INR',
    formula:
      'Modeled distance cost plus rider working-time cost, divided by fulfilled orders.',
  },
  {
    key: 'orders_per_rider_hour',
    title: 'Orders per rider-hour',
    unit: 'orders/h',
    formula:
      'Completed orders divided by available rider-hours in the simulation window.',
  },
  matchedMetrics[2],
  {
    key: 'decision_latency_p50_seconds',
    title: 'Median decision time',
    unit: 's',
    formula:
      '50th percentile of measured planning-cycle wall-clock compute durations.',
  },
  {
    key: 'decision_latency_p95_seconds',
    title: 'Decision time · 95th percentile',
    unit: 's',
    formula:
      '95th percentile of measured planning-cycle wall-clock compute durations.',
  },
] as const;
type Metric = (typeof fullMetrics)[number];

function formatValue(value: number | null, unit: Metric['unit']) {
  if (value == null) return '—';
  if (unit === 'INR') return money.format(value);
  if (unit === 's' && value < 1) return number.format(value * 1000) + ' ms';
  const numeric =
    value !== 0 && Math.abs(value) < 0.0001
      ? value.toPrecision(2)
      : number.format(value);
  return unit === '%' ? `${numeric}%` : `${numeric} ${unit}`;
}

function ComparisonTooltip({
  active,
  payload,
  label,
  metric,
}: TooltipContentProps & { metric: Metric }) {
  const reduce = useReducedMotion();
  const item = payload[0];
  if (!active || !item || item.value == null || label == null) return null;

  const tone = String(label) === 'Baseline' ? 'baseline' : 'optimized';
  return (
    <motion.div
      key={String(label)}
      className="chart-hover-tooltip"
      role="tooltip"
      initial={reduce ? false : { opacity: 0, y: 5, scale: 0.97 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      transition={{ duration: reduce ? 0 : 0.16, ease: [0.22, 1, 0.36, 1] }}
    >
      <span className="chart-hover-tooltip-label">{String(label)}</span>
      <div className="chart-hover-tooltip-row" data-tone={tone}>
        <i aria-hidden="true" />
        <span>{metric.title}</span>
        <strong>{formatValue(Number(item.value), metric.unit)}</strong>
      </div>
    </motion.div>
  );
}

function Formula({ formula }: { formula: string }) {
  const id = useId();
  const [open, setOpen] = useState(false);
  return (
    <span className="formula">
      <button
        type="button"
        aria-label="KPI formula"
        aria-describedby={id}
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
        onBlur={() => setOpen(false)}
        onKeyDown={(event) => {
          if (event.key === 'Escape') setOpen(false);
        }}
      >
        <Info size={14} aria-hidden="true" />
      </button>
      <span className="formula-text" id={id} role="tooltip" data-open={open}>
        {formula}
      </span>
    </span>
  );
}

function MetricCard({
  metric,
  baseline,
  optimized,
  delta,
}: {
  metric: Metric;
  baseline: number | null;
  optimized: number | null;
  delta?: number | null;
}) {
  const reduce = useReducedMotion();
  const change = formatMetricDelta(
    delta ?? null,
    metric.key !== 'on_time_delivery_percent' &&
      metric.key !== 'orders_per_rider_hour',
  );
  const bars = [
    { policy: 'Baseline', value: baseline, fill: '#64748b' },
    { policy: 'HyperSpeed', value: optimized, fill: '#10b981' },
  ];
  return (
    <section className="panel comparison-metric">
      <div className="comparison-title">
        <h3>{metric.title}</h3>
        <Formula formula={metric.formula} />
      </div>
      <dl className="comparison-values">
        {bars.map(({ policy, value }) => (
          <div key={policy}>
            <dt>{policy}</dt>
            <dd
              className="mono"
              title={
                metric.unit === 's' && value != null ? value + ' s' : undefined
              }
            >
              {formatValue(value, metric.unit)}
            </dd>
          </div>
        ))}
      </dl>
      <div className="comparison-chart">
        {baseline == null && optimized == null ? (
          <p className="muted">No samples available.</p>
        ) : (
          <ResponsiveContainer width="100%" height="100%">
            <BarChart
              data={bars}
              margin={{ top: 4, right: 9, bottom: 0, left: 0 }}
            >
              <CartesianGrid stroke="var(--line)" vertical={false} />
              <XAxis
                dataKey="policy"
                tick={{ fill: 'var(--muted)', fontSize: 11 }}
                tickLine={false}
                axisLine={false}
              />
              <YAxis
                width={56}
                tick={{ fill: 'var(--muted)', fontSize: 10 }}
                tickFormatter={(value: number) =>
                  metric.unit === 's' && value < 1
                    ? formatValue(value, 's')
                    : number.format(value)
                }
                tickLine={false}
                axisLine={false}
              />
              <Tooltip
                content={(props) => (
                  <ComparisonTooltip {...props} metric={metric} />
                )}
                cursor={{
                  fill: 'rgb(32 36 31 / 0.045)',
                  stroke: 'rgb(32 36 31 / 0.08)',
                  strokeWidth: 1,
                }}
                isAnimationActive={!reduce}
                animationDuration={160}
              />
              <Bar
                dataKey="value"
                name={metric.title}
                maxBarSize={52}
                radius={[3, 3, 0, 0]}
                isAnimationActive={!reduce}
                animationDuration={850}
                animationEasing="ease-out"
              >
                {bars.map(({ policy, fill }) => (
                  <Cell key={policy} fill={fill} />
                ))}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        )}
      </div>
      <p className="muted">
        Change vs. baseline{' '}
        <strong
          className="metric-delta"
          data-sentiment={change.sentiment}
          title={delta == null ? undefined : signs.format(delta) + '%'}
        >
          {change.text}
        </strong>
      </p>
    </section>
  );
}

function RunSamples({ name, metrics }: { name: string; metrics: Kpi }) {
  return (
    <p className="muted">
      <strong>{name}</strong> ·{' '}
      <span className="mono">
        {sample.format(metrics.delivered_order_count)}
      </span>{' '}
      delivered ·{' '}
      <span className="mono">
        {sample.format(metrics.undelivered_order_count)}
      </span>{' '}
      undelivered · <GeneratedTotal metrics={metrics} />
    </p>
  );
}

function Verdict({ data }: { data: Comparison }) {
  const {
    baseline,
    optimized,
    matched_deliveries: paired,
    delta_percent: delta,
  } = data;
  const extra =
    optimized.delivered_order_count - baseline.delivered_order_count;
  const pairedTime = paired?.delta_percent.average_delivery_time_minutes;
  const speed = pairedTime ?? delta.average_delivery_time_minutes;
  const saving =
    baseline.cost_per_order_inr == null || optimized.cost_per_order_inr == null
      ? null
      : baseline.cost_per_order_inr - optimized.cost_per_order_inr;
  const productivity = formatMetricDelta(
    delta.orders_per_rider_hour ?? null,
    false,
  );
  const cost = formatMetricDelta(
    delta.cost_per_order_inr == null ? null : -delta.cost_per_order_inr,
    false,
  );
  const faster = formatMetricDelta(speed == null ? null : -speed, false);
  const cards = [
    {
      title: 'Extra Orders Fulfilled',
      value: signs.format(extra),
      detail: 'Compared with baseline',
      tone: extra > 0 ? 'positive' : extra < 0 ? 'negative' : 'neutral',
    },
    {
      title:
        pairedTime == null
          ? 'Faster Delivery (Full Run)'
          : 'Faster Delivery (Paired)',
      value: faster.text,
      detail:
        pairedTime == null ? 'All delivered orders' : 'Same delivered orders',
      tone: faster.sentiment,
    },
    {
      title: 'Cost Saved / Order',
      value: saving == null ? '—' : money.format(saving),
      detail:
        cost.text === '—' ? 'Percentage unavailable' : cost.text + ' savings',
      tone: cost.sentiment,
    },
    {
      title: 'Rider Productivity',
      value: productivity.text,
      detail: 'Change in orders per rider-hour',
      tone: productivity.sentiment,
    },
  ];
  return (
    <section className="verdict" aria-label="Run comparison summary">
      {cards.map((card) => (
        <article key={card.title}>
          <h3>{card.title}</h3>
          <strong data-sentiment={card.tone}>{card.value}</strong>
          <p>{card.detail}</p>
        </article>
      ))}
    </section>
  );
}

export function ComparisonResults({
  data,
  error,
  loading,
}: {
  data?: Comparison;
  error?: string;
  loading: boolean;
}) {
  const paired = data?.matched_deliveries;
  return (
    <div className="stack">
      {error && (
        <p className="panel notice error" role="alert">
          {requestErrorDescription(error, 'comparison results')}
        </p>
      )}
      {loading && (
        <p className="panel notice" role="status">
          Loading comparison…
        </p>
      )}
      {!data && !error && !loading && (
        <p className="panel notice">
          Select a completed baseline and optimized run to compare.
        </p>
      )}
      {data && (
        <>
          <Verdict data={data} />
          <section className="stack" aria-label="Full run metrics">
            <div className="comparison-heading">
              <h2>Full-run metrics</h2>
              <span className="pill" data-status="simulation">
                SIMULATION
              </span>
            </div>
            <div className="comparison-samples">
              <RunSamples name="Baseline" metrics={data.baseline} />
              <RunSamples
                name="HyperSpeed (Optimized)"
                metrics={data.optimized}
              />
            </div>
            <div className="comparison-grid">
              {fullMetrics.map((metric) => (
                <MetricCard
                  key={metric.key}
                  metric={metric}
                  baseline={data.baseline[metric.key]}
                  optimized={data.optimized[metric.key]}
                  delta={data.delta_percent[metric.key]}
                />
              ))}
            </div>
          </section>
          <section className="stack" aria-label="Paired-cohort metrics">
            <div className="comparison-heading">
              <h2>Paired-cohort metrics</h2>
              <span className="pill" data-status="simulation">
                SIMULATION
              </span>
            </div>
            {paired ? (
              <>
                <p className="muted">
                  <span className="mono">
                    {sample.format(paired.delivered_order_count)}
                  </span>{' '}
                  shared deliveries ·{' '}
                  <span className="mono">
                    {sample.format(paired.eta_order_count)}
                  </span>{' '}
                  shared ETA samples
                </p>
                <div className="comparison-grid">
                  {matchedMetrics.map((metric) => (
                    <MetricCard
                      key={metric.key}
                      metric={metric}
                      baseline={paired.baseline[metric.key]}
                      optimized={paired.optimized[metric.key]}
                      delta={paired.delta_percent[metric.key]}
                    />
                  ))}
                </div>
              </>
            ) : (
              <p className="panel notice">
                Paired delivery metrics are unavailable for these runs.
              </p>
            )}
          </section>
        </>
      )}
    </div>
  );
}
