import { useCallback, useState } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  Rectangle,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
  type TooltipContentProps,
} from 'recharts';
import { apiClient } from '../../api/client';
import { useSnapshot } from '../../api/operationsFeed';
import {
  DataState,
  requestErrorDescription,
  Status,
  timestamp,
} from '../../app/ui';
import type { components } from '../../types/api';

const ranges = [
  { value: '6h', text: '6 hours' },
  { value: '24h', text: '24 hours' },
  { value: '7d', text: '7 days' },
] as const;
type Range = (typeof ranges)[number]['value'];
type Trend = components['schemas']['DashboardTrendResponse'];
const number = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 1 });
const hourly = new Intl.DateTimeFormat('en-IN', {
  timeZone: 'Asia/Kolkata',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});
const daily = new Intl.DateTimeFormat('en-IN', {
  timeZone: 'Asia/Kolkata',
  day: 'numeric',
  month: 'short',
});

function TrendTooltip({
  active,
  payload,
  label: bucket,
}: TooltipContentProps) {
  const reduce = useReducedMotion();
  if (!active || !payload.length || bucket == null) return null;

  return (
    <motion.div
      key={String(bucket)}
      className="chart-hover-tooltip"
      role="tooltip"
      initial={reduce ? false : { opacity: 0, y: 5, scale: 0.97 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      transition={{ duration: reduce ? 0 : 0.16, ease: [0.22, 1, 0.36, 1] }}
    >
      <span className="chart-hover-tooltip-label">
        {timestamp(String(bucket))}
      </span>
      {payload.map((item) => {
        const withinSla = item.dataKey === 'within_sla_order_count';
        return (
          <div
            className="chart-hover-tooltip-row"
            data-tone={withinSla ? 'sla' : 'orders'}
            key={String(item.dataKey)}
          >
            <i aria-hidden="true" />
            <span>{String(item.name ?? item.dataKey)}</span>
            <strong>{number.format(Number(item.value))}</strong>
          </div>
        );
      })}
    </motion.div>
  );
}

export function TrendBody({
  data,
  error,
  range,
}: {
  data?: Trend;
  error?: string;
  range: Range;
}) {
  const reduce = useReducedMotion();
  return (
    <>
      {error && (
        <div className="overview-chart-state">
          <DataState
            kind="error"
            title="Order trend is unavailable"
            description={requestErrorDescription(error, 'trend data')}
          />
        </div>
      )}
      {!data && !error && (
        <div className="overview-chart-state">
          <DataState
            kind="loading"
            title="Loading order trend"
            description="Fetching order placements and SLA delivery data."
          />
        </div>
      )}
      {data &&
        (!data.points.some((point) => point.order_count > 0) ? (
          <div className="overview-chart-state">
            <DataState
              kind="empty"
              title="No orders in this range"
              description="Try a wider time window to review more activity."
            />
          </div>
        ) : (
          <motion.div
            className="overview-chart"
            role="img"
            aria-label="Order placements and deliveries within SLA"
            initial={reduce ? false : { opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: reduce ? 0 : 0.55, ease: [0.22, 1, 0.36, 1] }}
          >
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={data.points}
                margin={{ top: 8, right: 12, bottom: 0, left: -14 }}
                barGap={5}
                barCategoryGap="22%"
              >
                <CartesianGrid
                  stroke="var(--line)"
                  vertical={false}
                  strokeDasharray="3 5"
                />
                <XAxis
                  dataKey="bucket_at"
                  tickFormatter={(value: string) =>
                    (range === '7d' ? daily : hourly).format(new Date(value))
                  }
                  minTickGap={22}
                  tickLine={false}
                  axisLine={false}
                  tickMargin={10}
                  tick={{ fill: 'var(--muted)', fontSize: 11 }}
                />
                <YAxis
                  allowDecimals={false}
                  width={40}
                  tickLine={false}
                  axisLine={false}
                  tick={{ fill: 'var(--muted)', fontSize: 11 }}
                />
                <Tooltip
                  content={(props) => <TrendTooltip {...props} />}
                  cursor={{
                    fill: 'rgb(32 36 31 / 0.045)',
                    stroke: 'rgb(32 36 31 / 0.08)',
                    strokeWidth: 1,
                  }}
                  isAnimationActive={!reduce}
                  animationDuration={160}
                />
                <Legend
                  verticalAlign="top"
                  align="right"
                  height={30}
                  iconType="circle"
                  iconSize={7}
                  wrapperStyle={{
                    color: 'var(--muted)',
                    fontSize: 11,
                    paddingBottom: 8,
                  }}
                />
                <Bar
                  dataKey="order_count"
                  name="Orders placed"
                  fill="#d5d9d0"
                  shape={(props) => (
                    <Rectangle
                      {...props}
                      y={props.height === 0 ? props.y - 2 : props.y}
                      height={props.height === 0 ? 2 : props.height}
                      fill={
                        props.height === 0 ? '#e5e8e1' : props.fill
                      }
                      radius={props.height === 0 ? 1 : [5, 5, 1, 1]}
                    />
                  )}
                  activeBar={{
                    fill: '#20241f',
                    stroke: '#fff',
                    strokeWidth: 1,
                  }}
                  radius={[5, 5, 1, 1]}
                  isAnimationActive={!reduce}
                  animationDuration={850}
                  animationEasing="ease-out"
                />
                <Bar
                  dataKey="within_sla_order_count"
                  name="Within SLA"
                  fill="#718b75"
                  shape={(props) => (
                    <Rectangle
                      {...props}
                      y={props.height === 0 ? props.y - 2 : props.y}
                      height={props.height === 0 ? 2 : props.height}
                      fill={
                        props.height === 0 ? '#cbd8cc' : props.fill
                      }
                      radius={props.height === 0 ? 1 : [5, 5, 1, 1]}
                    />
                  )}
                  activeBar={{
                    fill: '#20241f',
                    stroke: '#fff',
                    strokeWidth: 1,
                  }}
                  radius={[5, 5, 1, 1]}
                  isAnimationActive={!reduce}
                  animationDuration={1000}
                  animationEasing="ease-out"
                />
              </BarChart>
            </ResponsiveContainer>
          </motion.div>
        ))}
      {data && (
        <div className="chart-meta trend-source">
          <Status value={data.data_mode} />
          <time className="mono muted" dateTime={data.last_updated_at}>
            {timestamp(data.last_updated_at)}
          </time>
        </div>
      )}
    </>
  );
}

export function OrderTrend() {
  const [range, setRange] = useState<Range>('7d');
  const load = useCallback(
    async (signal: AbortSignal) =>
      (
        await apiClient.GET('/api/v1/dashboard/trend', {
          params: { query: { window: range } },
          signal,
        })
      ).data,
    [range],
  );
  const snapshot = useSnapshot('summary', load);
  return (
    <section className="panel trend-panel">
      <div className="panel-header">
        <div>
          <span className="section-eyebrow">ORDERS &amp; DELIVERY</span>
          <h2>Order flow</h2>
          <p>
            Orders placed and orders within SLA. Zero-value periods are marked
            at the baseline.
          </p>
        </div>
        <div className="segments" role="group" aria-label="Trend range">
          {ranges.map(({ value, text }) => (
            <button
              key={value}
              onClick={() => setRange(value)}
              aria-pressed={value === range}
            >
              {text}
            </button>
          ))}
        </div>
      </div>
      <TrendBody data={snapshot?.data} error={snapshot?.error} range={range} />
    </section>
  );
}
