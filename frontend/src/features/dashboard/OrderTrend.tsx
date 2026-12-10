import { useCallback, useState } from 'react';
import {
  Area,
  AreaChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { apiClient } from '../../api/client';
import { useSnapshot } from '../../api/operationsFeed';
import { Status, timestamp } from '../../app/ui';
import type { components } from '../../types/api';

const ranges = [
  { value: '6h', text: '6 hours' },
  { value: '24h', text: '24 hours' },
  { value: '7d', text: '7 days' },
] as const;
type Range = (typeof ranges)[number]['value'];
type Trend = components['schemas']['DashboardTrendResponse'];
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

export function TrendBody({
  data,
  error,
  range,
}: {
  data?: Trend;
  error?: string;
  range: Range;
}) {
  return (
    <>
      {error && (
        <p className="notice error" role="alert">
          {error}
        </p>
      )}
      {!data && !error && (
        <p className="notice" role="status">
          Loading order trend…
        </p>
      )}
      {data &&
        (!data.points.some((point) => point.order_count > 0) ? (
          <p className="notice">No orders in this range.</p>
        ) : (
          <div
            className="overview-chart"
            aria-label="Order placements and on-time deliveries"
          >
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart
                data={data.points}
                margin={{ top: 16, right: 17, bottom: 2, left: 0 }}
              >
                <defs>
                  <linearGradient id="order-fill" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#a78bfa" stopOpacity={0.33} />
                    <stop
                      offset="100%"
                      stopColor="#a78bfa"
                      stopOpacity={0.03}
                    />
                  </linearGradient>
                  <linearGradient id="sla-fill" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#22d3ee" stopOpacity={0.27} />
                    <stop
                      offset="100%"
                      stopColor="#22d3ee"
                      stopOpacity={0.02}
                    />
                  </linearGradient>
                </defs>
                <CartesianGrid stroke="var(--line)" vertical={false} />
                <XAxis
                  dataKey="bucket_at"
                  tickFormatter={(value: string) =>
                    (range === '7d' ? daily : hourly).format(new Date(value))
                  }
                  minTickGap={22}
                  tickLine={false}
                  axisLine={false}
                  tick={{ fill: 'var(--muted)', fontSize: 11 }}
                />
                <YAxis
                  allowDecimals={false}
                  width={42}
                  tickLine={false}
                  axisLine={false}
                  tick={{ fill: 'var(--muted)', fontSize: 11 }}
                />
                <Tooltip
                  labelFormatter={(value) => timestamp(String(value))}
                  contentStyle={{
                    background: 'var(--canvas)',
                    borderColor: 'var(--line)',
                  }}
                />
                <Legend />
                <Area
                  type="linear"
                  dataKey="order_count"
                  name="Orders placed"
                  stroke="#a78bfa"
                  fill="url(#order-fill)"
                  isAnimationActive={false}
                />
                <Area
                  type="linear"
                  dataKey="within_sla_order_count"
                  name="Delivered within SLA"
                  stroke="#22d3ee"
                  fill="url(#sla-fill)"
                  isAnimationActive={false}
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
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
  const [range, setRange] = useState<Range>('24h');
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
          <h2>Order &amp; SLA trend</h2>
          <p>Orders placed and delivered within SLA by placement time</p>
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
