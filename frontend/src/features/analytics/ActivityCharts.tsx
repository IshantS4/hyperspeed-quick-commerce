import { useId, useState, type CSSProperties } from 'react';
import { useReducedMotion } from 'motion/react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
  type TooltipContentProps,
} from 'recharts';
import type { components } from '../../types/api';

type Activity = components['schemas']['SimulationRunActivity'];
type StoreMetrics = components['schemas']['SimulationStoreMetrics'];
type TimelinePoint = {
  label: string;
  placed?: number;
  delivered?: number;
  minutes?: number | null;
  sales?: number | null;
};

const number = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 1 });
const rupees = new Intl.NumberFormat('en-IN', {
  style: 'currency',
  currency: 'INR',
  maximumFractionDigits: 0,
});
export const quantity = (value: number | null | undefined, suffix = '') =>
  value == null ? '—' : number.format(value) + suffix;
export const money = (value: number | null | undefined) =>
  value == null ? '—' : rupees.format(value);
export const minutes = (seconds: number | null | undefined) =>
  seconds == null ? '—' : quantity(seconds / 60, ' min');
export const simTime = (seconds: number) => {
  const hours = Math.floor(seconds / 3600);
  const minute = Math.floor(seconds / 60) % 60;
  return `${hours}:${String(minute).padStart(2, '0')}`;
};

export function recordedBuckets(activity: Activity) {
  return activity.buckets.filter(
    (bucket) =>
      bucket.starts_at_seconds < activity.elapsed_seconds ||
      bucket.placed_order_count ||
      bucket.delivered_order_count,
  );
}

function ActivityTooltip({
  active,
  label,
  payload,
  metric,
}: TooltipContentProps & { metric: string }) {
  if (!active || !payload.length) return null;
  return (
    <div className="analytics-tooltip" role="tooltip">
      <strong>{String(label)}</strong>
      {payload
        .filter(({ value }) => value != null)
        .map(({ name, value, dataKey }) => (
          <div key={String(dataKey)}>
            <span>{String(name)}</span>
            <b>
              {metric === 'sales'
                ? money(Number(value))
                : quantity(Number(value), metric === 'minutes' ? ' min' : '')}
            </b>
          </div>
        ))}
    </div>
  );
}

export function ActivityTimeline({ activity }: { activity: Activity }) {
  const [metric, setMetric] = useState<'orders' | 'minutes' | 'sales'>(
    'orders',
  );
  const reduced = useReducedMotion();
  const id = useId();
  const modes = [
    { value: 'orders', label: 'Orders' },
    { value: 'minutes', label: 'Delivery time' },
    ...(activity.gross_sales_inr == null
      ? []
      : [{ value: 'sales', label: 'Gross sales' }]),
  ] as const;
  const selected =
    metric === 'sales' && activity.gross_sales_inr == null ? 'orders' : metric;
  const points: TimelinePoint[] = recordedBuckets(activity).map((bucket) => ({
    label: simTime(bucket.starts_at_seconds),
    placed: bucket.placed_order_count,
    delivered: bucket.delivered_order_count,
    minutes:
      bucket.average_delivery_time_seconds == null
        ? null
        : bucket.average_delivery_time_seconds / 60,
    sales: bucket.gross_sales_inr,
  }));
  const series =
    selected === 'orders'
      ? [
          { key: 'placed', label: 'Placed', fill: `url(#${id})` },
          { key: 'delivered', label: 'Delivered', fill: 'var(--chart-ink)' },
        ]
      : [
          {
            key: selected,
            label:
              selected === 'sales'
                ? 'Simulated gross sales'
                : 'Average delivery time',
            fill: 'var(--chart-ink)',
          },
        ];
  return (
    <section className="analytics-card analytics-timeline" data-cursor-card>
      <header className="analytics-card-heading">
        <div>
          <h2>Activity timeline</h2>
          <p>By elapsed simulation time</p>
        </div>
        <div
          className="analytics-segments"
          role="group"
          aria-label="Timeline metric"
        >
          {modes.map((mode) => (
            <button
              type="button"
              key={mode.value}
              aria-pressed={selected === mode.value}
              onClick={() => setMetric(mode.value as typeof metric)}
            >
              {mode.label}
            </button>
          ))}
        </div>
      </header>
      <div
        className="analytics-chart"
        aria-label={`${selected === 'orders' ? 'Order volume' : series[0]?.label ?? 'Activity'} timeline`}
      >
        {points.some((point) =>
          series.some(({ key }) => point[key as keyof TimelinePoint] != null),
        ) ? (
          <ResponsiveContainer width="100%" height="100%" minWidth={0}>
            <BarChart
              data={points}
              margin={{ top: 9, right: 10, left: 0, bottom: 4 }}
              barGap={4}
              accessibilityLayer
            >
              <defs>
                <pattern
                  id={id}
                  width="7"
                  height="7"
                  patternTransform="rotate(35)"
                  patternUnits="userSpaceOnUse"
                >
                  <rect width="7" height="7" fill="var(--chart-soft)" />
                  <path
                    d="M0 0v7"
                    stroke="var(--chart-stripe)"
                    strokeWidth="3"
                  />
                </pattern>
              </defs>
              <CartesianGrid
                vertical={false}
                stroke="var(--analytics-line)"
                strokeDasharray="3 4"
              />
              <XAxis
                dataKey="label"
                tickLine={false}
                axisLine={false}
                tick={{ fill: 'var(--analytics-muted)', fontSize: 11 }}
              />
              <YAxis
                width={selected === 'sales' ? 67 : 44}
                tickLine={false}
                axisLine={false}
                allowDecimals={selected === 'minutes'}
                tick={{ fill: 'var(--analytics-muted)', fontSize: 11 }}
                tickFormatter={(value: number) =>
                  selected === 'sales' ? money(value) : quantity(value)
                }
              />
              <Tooltip
                cursor={{ fill: 'var(--analytics-line)', opacity: 0.45 }}
                content={(props) => (
                  <ActivityTooltip {...props} metric={selected} />
                )}
              />
              {series.map(({ key, label, fill }) => (
                <Bar
                  key={key}
                  dataKey={key}
                  name={label}
                  fill={fill}
                  maxBarSize={32}
                  radius={[7, 7, 2, 2]}
                  activeBar={{ stroke: 'var(--chart-ink)', strokeWidth: 1.2 }}
                  isAnimationActive={!reduced}
                  animationDuration={600}
                  animationEasing="ease-out"
                />
              ))}
            </BarChart>
          </ResponsiveContainer>
        ) : (
          <p className="analytics-empty">
            Activity will appear as this run progresses.
          </p>
        )}
      </div>
      {selected === 'orders' && (
        <div className="analytics-legend">
          <span>Placed</span>
          <span>Delivered</span>
        </div>
      )}
    </section>
  );
}

export function ActivityHeatmap({ activity }: { activity: Activity }) {
  const buckets = recordedBuckets(activity);
  const incoming = buckets.map((bucket) => bucket.placed_order_count ?? 0);
  const fulfilled = buckets.map((bucket) => bucket.delivered_order_count ?? 0);
  if (!buckets.length) return null;
  const maximum = Math.max(1, ...incoming, ...fulfilled);
  return (
    <section className="analytics-card" data-cursor-card>
      <header className="analytics-card-heading">
        <div>
          <h2>Order intensity</h2>
          <p>Orders per time window</p>
        </div>
      </header>
      <div className="analytics-heat-scroll">
        <div
          className="analytics-heatmap"
          style={{ '--bucket-count': buckets.length } as CSSProperties}
        >
          <span />
          {buckets.map((bucket) => (
            <span key={bucket.starts_at_seconds}>
              {simTime(bucket.starts_at_seconds)}
            </span>
          ))}
          {(
            [
              ['Placed', incoming],
              ['Delivered', fulfilled],
            ] as const
          ).map(([name, values]) => (
            <div className="analytics-heat-row" key={name}>
              <strong>{name}</strong>
              {buckets.map((bucket, index) => {
                const value = values[index] ?? 0;
                const range = `${simTime(bucket.starts_at_seconds)}–${simTime(bucket.ends_at_seconds)}`;
                return (
                  <span
                    className="analytics-heat-cell"
                    key={bucket.starts_at_seconds}
                    tabIndex={0}
                    style={
                      {
                        '--intensity': `${(value / maximum) * 88 + 7}%`,
                      } as CSSProperties
                    }
                    aria-label={`${value} ${name.toLowerCase()} orders at ${range}`}
                  >
                    {value}
                    <span role="tooltip">
                      {value} {name.toLowerCase()} · {range}
                    </span>
                  </span>
                );
              })}
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

const mixColors = ['#277a65', '#6c79ad', '#bc814b', '#709b8b', '#9a8eb6'];

export function DeliveryShare({ stores }: { stores: StoreMetrics[] }) {
  const [selected, setSelected] = useState<string>();
  const total = stores.reduce(
    (sum, store) => sum + (store.delivered_order_count ?? 0),
    0,
  );
  const active = stores.find((store) => store.store_id === selected);
  let start = 0;
  const slices = stores.map((store, index) => {
    const from = start;
    start += total ? ((store.delivered_order_count ?? 0) / total) * 100 : 0;
    const color = mixColors[index % mixColors.length];
    return { id: store.store_id, from, to: start, color };
  });
  const stops = slices.map(({ id, from, to, color }) =>
    `${active && active.store_id !== id ? 'var(--analytics-line)' : color} ${from}% ${to}%`,
  );
  return (
    <div className="analytics-mix">
      <div
        className="analytics-ring"
        style={{
          background: total ? `conic-gradient(${stops.join(',')})` : undefined,
        }}
        onPointerMove={(event) => {
          if (!total || event.pointerType === 'touch') return;
          const bounds = event.currentTarget.getBoundingClientRect();
          const x = event.clientX - bounds.left - bounds.width / 2;
          const y = event.clientY - bounds.top - bounds.height / 2;
          const distance = Math.hypot(x, y) / (bounds.width / 2);
          if (distance < 0.72 || distance > 1) {
            setSelected(undefined);
            return;
          }
          const turn = (Math.atan2(x, -y) / (2 * Math.PI) + 1) % 1;
          const position = turn * 100;
          setSelected(slices.find(({ from, to }) => from <= position && position < to)?.id);
        }}
        onPointerLeave={() => setSelected(undefined)}
      >
        <div aria-live="polite">
          <strong>
            {active && total
              ? quantity(
                  ((active.delivered_order_count ?? 0) / total) * 100,
                  '%',
                )
              : quantity(total)}
          </strong>
          <span>{active && total ? 'of deliveries' : 'delivered'}</span>
        </div>
      </div>
      <div
        className="analytics-mix-legend"
        aria-label="Delivery share by store"
      >
        {stores.map((store, index) => (
          <button
            type="button"
            key={store.store_id}
            aria-pressed={selected === store.store_id}
            onFocus={() => setSelected(store.store_id)}
            onBlur={() => setSelected(undefined)}
            onPointerEnter={() => setSelected(store.store_id)}
            onPointerLeave={() => setSelected(undefined)}
            onClick={() => setSelected(store.store_id)}
          >
            <i
              style={{ background: mixColors[index % mixColors.length] }}
              aria-hidden="true"
            />
            <span>{store.name}</span>
            <strong>{quantity(store.delivered_order_count ?? 0)}</strong>
          </button>
        ))}
      </div>
    </div>
  );
}
