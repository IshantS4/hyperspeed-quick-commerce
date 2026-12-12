import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AnimatePresence,
  animate,
  motion,
  useReducedMotion,
} from 'motion/react';
import {
  Activity,
  ArrowRight,
  ArrowUpRight,
  Bike,
  Clock3,
  Info,
  Package,
  PackageCheck,
  Play,
  RefreshCw,
  Square,
  Store,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Line,
  LineChart,
  LabelList,
  RadialBar,
  RadialBarChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { apiClient } from '../../api/client';
import './overview.css';
import {
  invalidate,
  loadSummary,
  useSnapshot,
} from '../../api/operationsFeed';
import {
  DataState,
  label,
  requestErrorDescription,
  Status,
  timestamp,
} from '../../app/ui';
import type { components } from '../../types/api';
import { LiveMap } from '../live-map/LiveMap';
import {
  LIVE_SIMULATION_SECONDS_PER_WALL_SECOND,
  liveDemandProfile,
  simulation2Request,
} from '../simulation/playback';
import { stopSimulationRun } from '../simulation/stopRun';
import { FlowButtonContent } from '../../app/FlowButtonContent';
import { Metric } from '../analytics/SimulationReport';
import '../analytics/analytics.css';

type Summary = components['schemas']['DashboardSummaryResponse'];
type OrderRecord = components['schemas']['Order'];
type OrderTimestamp = Pick<OrderRecord, 'placed_at'>;
const number = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 1 });
const demandWeekdayIndex: Record<string, number> = {
  Mon: 0,
  Tue: 1,
  Wed: 2,
  Thu: 3,
  Fri: 4,
  Sat: 5,
  Sun: 6,
};
const demandWeekdays = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const demandDayLabels = ['M', 'T', 'W', 'T', 'F', 'S', 'S'];
const demandDayparts = ['00–06', '06–12', '12–18', '18–24'];
const demandTimeFormat = new Intl.DateTimeFormat('en-US', {
  timeZone: 'Asia/Kolkata',
  weekday: 'short',
  hour: '2-digit',
  hourCycle: 'h23',
});
const clockFormat = new Intl.DateTimeFormat('en-IN', {
  timeZone: 'Asia/Kolkata',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});
const dateFormat = new Intl.DateTimeFormat('en-IN', {
  timeZone: 'Asia/Kolkata',
  weekday: 'short',
  day: 'numeric',
  month: 'short',
});

export function getDemandBuckets(orders: OrderTimestamp[]): number[][] {
  const buckets = Array.from({ length: 4 }, () => Array<number>(7).fill(0));
  for (const order of orders) {
    const parts = demandTimeFormat.formatToParts(new Date(order.placed_at));
    const weekday = parts.find((part) => part.type === 'weekday')?.value;
    const hour = Number(parts.find((part) => part.type === 'hour')?.value);
    const day = demandWeekdayIndex[weekday ?? ''];
    if (day === undefined || !Number.isInteger(hour) || hour < 0 || hour > 23)
      continue;
    const bucket = buckets[Math.floor(hour / 6)];
    if (bucket) bucket[day] = (bucket[day] ?? 0) + 1;
  }
  return buckets;
}

const cards = [
  {
    title: 'Active orders',
    key: 'active_order_count',
    Icon: Package,
    tone: 'ink',
    detail: (data: Summary) =>
      `${number.format(data.pending_order_count)} pending · ${number.format(data.orders_per_hour)} placed in the past hour`,
  },
  {
    title: 'Available riders',
    key: 'available_rider_count',
    Icon: Bike,
    tone: 'white',
    detail: (data: Summary) =>
      `${number.format(data.busy_rider_count)} busy · ${number.format(data.offline_rider_count)} offline`,
  },
  {
    title: 'Open stores',
    key: 'open_store_count',
    Icon: Store,
    tone: 'white',
    detail: (data: Summary) => `${number.format(data.busy_store_count)} busy`,
  },
  {
    title: 'SLA at risk',
    key: 'sla_at_risk_order_count',
    Icon: Activity,
    tone: 'white',
    detail: (data: Summary) =>
      `${number.format(data.delayed_order_count)} breached`,
  },
] as const;
type MetricKey = (typeof cards)[number]['key'];
type MetricTooltipTone = 'neutral' | 'positive' | 'warning' | 'critical';
type MetricTooltipRow = {
  label: string;
  value: number;
  tone: MetricTooltipTone;
};

function metricTooltipRows(key: MetricKey, data: Summary): MetricTooltipRow[] {
  switch (key) {
    case 'active_order_count':
      return [
        {
          label: 'Pending assignment',
          value: data.pending_order_count,
          tone: 'warning',
        },
        {
          label: 'Placed this hour',
          value: data.orders_per_hour,
          tone: 'neutral',
        },
      ];
    case 'available_rider_count':
      return [
        { label: 'Busy', value: data.busy_rider_count, tone: 'warning' },
        { label: 'Offline', value: data.offline_rider_count, tone: 'neutral' },
      ];
    case 'open_store_count':
      return [
        { label: 'Busy', value: data.busy_store_count, tone: 'warning' },
      ];
    case 'sla_at_risk_order_count':
      return [
        {
          label: 'At risk',
          value: data.sla_at_risk_order_count,
          tone: 'warning',
        },
        {
          label: 'Breached',
          value: data.delayed_order_count,
          tone: 'critical',
        },
      ];
  }
}

function AnimatedValue({ value }: { value?: number }) {
  const reduce = useReducedMotion();
  const previous = useRef(0);
  const [displayed, setDisplayed] = useState(value);

  useEffect(() => {
    if (value === undefined) {
      previous.current = 0;
      setDisplayed(undefined);
      return;
    }

    const from = previous.current;
    previous.current = value;
    if (reduce) {
      setDisplayed(value);
      return;
    }
    setDisplayed(from);
    const controls = animate(from, value, {
      duration: 0.85,
      ease: [0.22, 1, 0.36, 1],
      onUpdate: (current) => setDisplayed(Math.round(current)),
    });
    return () => controls.stop();
  }, [reduce, value]);

  return (
    <span aria-label={value === undefined ? 'Unavailable' : number.format(value)}>
      {value === undefined ? '—' : number.format(displayed ?? value)}
    </span>
  );
}

export function OverviewMetrics({
  data,
  previous,
}: {
  data?: Summary;
  previous?: Summary;
}) {
  const reduce = useReducedMotion();
  return (
    <div className="overview-kpis" aria-label="Operational key indicators">
      {cards.map(({ title, key, Icon, tone, detail }, index) => {
        const delta =
          data && previous?.data_mode === data.data_mode
            ? data[key] - previous[key]
            : null;
        const tooltipId = `metric-tooltip-${key}`;
        const tooltipRows = data ? metricTooltipRows(key, data) : [];
        return (
          <motion.section
            className="overview-metric"
            data-tone={tone}
            key={key}
            tabIndex={0}
            aria-describedby={tooltipId}
            initial={reduce ? false : { opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            whileHover={reduce ? undefined : { y: -3 }}
            transition={{
              duration: reduce ? 0 : 0.48,
              ease: [0.22, 1, 0.36, 1],
              delay: reduce ? 0 : index * 0.07,
            }}
          >
            <div className="overview-metric-top">
              <span className="overview-metric-icon">
                <Icon size={16} aria-hidden="true" />
              </span>
              <h2>{title}</h2>
              <Info className="overview-metric-help" size={13} aria-hidden="true" />
              {delta !== null && (
                <span
                  className="metric-change mono"
                  title="Difference from the previous dashboard refresh"
                >
                  {delta > 0 ? '+' : ''}
                  {number.format(delta)}
                </span>
              )}
            </div>
            <strong className="overview-metric-value mono">
              <AnimatedValue value={data?.[key]} />
            </strong>
            <div className="overview-metric-bottom">
              <span className="overview-metric-detail">
                {data ? detail(data) : 'Awaiting live data'}
              </span>
              {key === 'active_order_count' && (
                <span className="metric-mini-bars" aria-hidden="true">
                  {[0, 1, 2, 3, 4].map((bar) => (
                    <i key={bar} />
                  ))}
                </span>
              )}
              {key === 'available_rider_count' && data && (
                <span className="metric-rider-dots" aria-hidden="true">
                  <i />
                  <i />
                  <i />
                </span>
              )}
              {key === 'open_store_count' && (
                <span className="metric-store-orbit" aria-hidden="true">
                  <Store size={17} />
                </span>
              )}
              {key === 'sla_at_risk_order_count' && data && (
                <span className="metric-sla-pills">
                  <span>{number.format(data.sla_at_risk_order_count)} at risk</span>
                  <span>{number.format(data.delayed_order_count)} breached</span>
                </span>
              )}
            </div>
            <div
              className="overview-metric-tooltip"
              id={tooltipId}
              role="tooltip"
            >
              <div className="metric-tooltip-heading">
                <strong>{title}</strong>
                <b className="mono">
                  {data ? number.format(data[key]) : '—'}
                </b>
              </div>
              {data ? (
                <>
                  <dl>
                    {tooltipRows.map(({ label: rowLabel, value, tone }) => (
                      <div key={rowLabel} data-tone={tone}>
                        <dt>
                          <i aria-hidden="true" />
                          {rowLabel}
                        </dt>
                        <dd className="mono">{number.format(value)}</dd>
                      </div>
                    ))}
                  </dl>
                  <time dateTime={data.last_updated_at}>
                    Updated {timestamp(data.last_updated_at)}
                  </time>
                </>
              ) : (
                <p>Details appear when the operations snapshot loads.</p>
              )}
            </div>
          </motion.section>
        );
      })}
    </div>
  );
}

export function FleetUtilization({ data }: { data?: Summary }) {
  const reduce = useReducedMotion();
  const utilization = data?.rider_utilization_percent;
  const progress =
    utilization == null ? 0 : Math.min(100, Math.max(0, utilization)) / 100;
  const circumference = Math.PI * 76;

  return (
    <motion.section
      className="fleet-feature"
      aria-label="Rider fleet utilization"
      initial={reduce ? false : { opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{
        duration: reduce ? 0 : 0.55,
        ease: [0.22, 1, 0.36, 1],
        delay: reduce ? 0 : 0.18,
      }}
    >
      <div className="fleet-gauge-wrap">
        <svg
          className="fleet-gauge"
          viewBox="0 0 200 122"
          role="img"
          aria-label={
            utilization == null
              ? 'Rider utilization unavailable'
              : `Rider utilization ${number.format(utilization)} percent`
          }
        >
          <path className="fleet-gauge-track" d="M 24 106 A 76 76 0 0 1 176 106" />
          <motion.path
            className="fleet-gauge-value"
            d="M 24 106 A 76 76 0 0 1 176 106"
            strokeDasharray={circumference}
            initial={reduce ? false : { strokeDashoffset: circumference }}
            animate={{
              strokeDashoffset: circumference * (1 - progress),
            }}
            transition={{ duration: reduce ? 0 : 1.1, ease: [0.22, 1, 0.36, 1] }}
          />
          <circle className="fleet-gauge-cap" cx="24" cy="106" r="3" />
          <circle className="fleet-gauge-cap" cx="176" cy="106" r="3" />
        </svg>
        <div className="fleet-gauge-value-label">
          <strong className="mono">
            {utilization == null ? '—' : `${number.format(utilization)}%`}
          </strong>
          <span>rider utilization</span>
        </div>
      </div>
      <div className="fleet-feature-copy">
        <span className="fleet-eyebrow">FLEET SNAPSHOT</span>
        <h2>Rider capacity</h2>
        <p>
          {utilization == null
            ? 'Utilization is not available in the latest operations snapshot.'
            : 'Live utilization reported by the operations service.'}
        </p>
        <div className="fleet-feature-stats">
          <span>
            <i data-tone="available" />
            Available <strong>{data?.available_rider_count ?? '—'}</strong>
          </span>
          <span>
            <i data-tone="busy" />
            Busy <strong>{data?.busy_rider_count ?? '—'}</strong>
          </span>
          <span>
            <i data-tone="offline" />
            Offline <strong>{data?.offline_rider_count ?? '—'}</strong>
          </span>
        </div>
        <div className="fleet-feature-footer">
          <span>{data ? <Status value={data.data_mode} /> : 'Waiting for data'}</span>
          <Link to="/riders" aria-label="View riders">
            View fleet <ArrowRight size={15} aria-hidden="true" />
          </Link>
        </div>
      </div>
    </motion.section>
  );
}

export function DemandHeatmap() {
  const reduce = useReducedMotion();
  const gridFrameRef = useRef<HTMLDivElement>(null);
  const [activeCell, setActiveCell] = useState<{
    row: number;
    column: number;
    x: number;
    y: number;
    value: number;
  }>();
  const load = useCallback(
    async (signal: AbortSignal) =>
      (
        await apiClient.GET('/api/v1/orders', {
          params: { query: { page: 1, page_size: 100 } },
          signal,
        })
      ).data,
    [],
  );
  const snapshot = useSnapshot('orders', load);
  const orders = snapshot?.data?.items ?? [];
  const buckets = getDemandBuckets(orders);
  const maxCount = Math.max(0, ...buckets.flat());
  const sampleSize = snapshot?.data?.items.length;
  const totalOrders = snapshot?.data?.total;

  function showCell(row: number, column: number, element: HTMLElement) {
    const frame = gridFrameRef.current;
    if (!frame) return;
    const frameRect = frame.getBoundingClientRect();
    const cellRect = element.getBoundingClientRect();
    const center = cellRect.left - frameRect.left + cellRect.width / 2;
    setActiveCell({
      row,
      column,
      x: Math.max(90, Math.min(center, frameRect.width - 90)),
      y: cellRect.top - frameRect.top,
      value: buckets[row]?.[column] ?? 0,
    });
  }

  return (
    <motion.section
      className="panel demand-panel"
      aria-labelledby="demand-title"
      initial={reduce ? false : { opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: reduce ? 0 : 0.5, delay: reduce ? 0 : 0.28 }}
    >
      <div className="panel-header">
        <div>
          <span className="section-eyebrow">DEMAND RHYTHM</span>
          <h2 id="demand-title">Daypart activity</h2>
          <p>Order placements by weekday and Bengaluru time</p>
        </div>
        <div className="demand-header-meta">
          <span className="demand-sample-tag">
            {snapshot?.error
              ? 'Unavailable'
              : sampleSize === undefined
                ? 'Loading'
                : `${number.format(sampleSize)} orders`}
          </span>
          <span
            className="demand-scale"
            aria-label={`Order count scale, zero to ${number.format(maxCount)}`}
          >
            <span>0</span>
            {[0, 1, 2, 3, 4].map((level) => (
              <i key={level} data-level={level} />
            ))}
            <span>{number.format(maxCount)}</span>
          </span>
        </div>
      </div>
      <div className="demand-grid-frame" ref={gridFrameRef}>
        <div className="demand-time-labels" aria-hidden="true">
          {demandDayparts.map((part) => (
            <span key={part}>{part}</span>
          ))}
        </div>
        <div className="demand-grid-content">
          <div
            className="demand-grid"
            role="group"
            aria-label="Order counts by weekday and six-hour local time bucket"
          >
            {demandDayparts.map((part, row) =>
              demandWeekdays.map((day, column) => {
                const value = buckets[row]?.[column] ?? 0;
                const level =
                  value === 0 || maxCount === 0
                    ? 0
                    : Math.max(1, Math.ceil((value / maxCount) * 4));
                return (
                  <motion.button
                    type="button"
                    className="demand-cell"
                    data-level={level}
                    key={`${row}-${column}`}
                    aria-label={`${day}, ${part}: ${number.format(value)} orders`}
                    onPointerEnter={(event) =>
                      showCell(row, column, event.currentTarget)
                    }
                    onPointerLeave={() => setActiveCell(undefined)}
                    onFocus={(event) =>
                      showCell(row, column, event.currentTarget)
                    }
                    onBlur={() => setActiveCell(undefined)}
                    initial={reduce ? false : { opacity: 0, scale: 0.72 }}
                    animate={{ opacity: 1, scale: 1 }}
                    whileHover={reduce ? undefined : { scale: 1.06 }}
                    transition={{
                      duration: reduce ? 0 : 0.26,
                      delay: reduce ? 0 : 0.16 + (row * 7 + column) * 0.014,
                      ease: [0.22, 1, 0.36, 1],
                    }}
                  />
                );
              }),
            )}
          </div>
          <div className="demand-day-labels" aria-hidden="true">
            {demandDayLabels.map((day, index) => (
              <span key={`${day}-${index}`}>{day}</span>
            ))}
          </div>
        </div>
        <AnimatePresence>
          {activeCell && (
            <motion.div
              className="demand-tooltip"
              role="tooltip"
              initial={reduce ? false : { opacity: 0, y: 4, scale: 0.96 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={reduce ? { opacity: 0 } : { opacity: 0, y: 3, scale: 0.97 }}
              transition={{ duration: reduce ? 0 : 0.16 }}
              style={{
                left: activeCell.x,
                top: Math.max(3, activeCell.y - 44),
                translateX: '-50%',
              }}
            >
              <strong className="mono">
                {number.format(activeCell.value)} orders
              </strong>
              <span>
                {demandWeekdays[activeCell.column]} ·{' '}
                {demandDayparts[activeCell.row]}
              </span>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
      <div className="demand-note">
        {snapshot?.error ? (
          <DataState
            kind="error"
            title="Order activity is unavailable"
            description={requestErrorDescription(
              snapshot.error,
              'order timestamps',
            )}
          />
        ) : !snapshot?.data ? (
          <DataState
            kind="loading"
            title="Loading order activity"
            description="Fetching order timestamps to populate the daypart grid."
          />
        ) : sampleSize === 0 ? (
          <DataState
            kind="empty"
            title="No orders to plot"
            description="The orders endpoint returned no records for this sample."
          />
        ) : (
          `Based on ${number.format(orders.length)}${totalOrders !== undefined && totalOrders > orders.length ? ` of ${number.format(totalOrders)}` : ''} order records. Empty cells mean no matching orders in this sample, not zero historical demand.`
        )}
      </div>
    </motion.section>
  );
}

export function FleetDistribution({ data }: { data?: Summary }) {
  const reduce = useReducedMotion();
  const [hoveredPart, setHoveredPart] = useState<string>();
  const parts = [
    { label: 'Available', value: data?.available_rider_count ?? 0, tone: 'available' },
    { label: 'Busy', value: data?.busy_rider_count ?? 0, tone: 'busy' },
    { label: 'Offline', value: data?.offline_rider_count ?? 0, tone: 'offline' },
  ] as const;
  const activePart = parts.find((part) => part.label === hoveredPart);
  const total = parts.reduce((sum, part) => sum + part.value, 0);
  const radius = 43;
  const circumference = 2 * Math.PI * radius;
  let offset = 0;

  return (
    <motion.section
      className="panel fleet-distribution"
      aria-labelledby="fleet-distribution-title"
      initial={reduce ? false : { opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: reduce ? 0 : 0.5, delay: reduce ? 0 : 0.34 }}
    >
      <div className="panel-header">
        <div>
          <span className="section-eyebrow">FLEET MIX</span>
          <h2 id="fleet-distribution-title">Rider availability</h2>
        </div>
        <Link className="panel-arrow" to="/riders" aria-label="Open riders">
          <ArrowUpRight size={16} aria-hidden="true" />
        </Link>
      </div>
      <div className="fleet-distribution-content">
        <div className="fleet-donut-wrap">
          <svg
            className="fleet-donut"
            viewBox="0 0 100 100"
            role="img"
            aria-label={
              data
                ? `Rider counts: ${parts.map((part) => `${part.label} ${part.value}`).join(', ')}`
                : 'Rider distribution unavailable'
            }
          >
            <circle className="fleet-donut-track" cx="50" cy="50" r={radius} />
            {total > 0 &&
              parts.map((part) => {
                const length = (part.value / total) * circumference;
                const currentOffset = offset;
                offset += length;
                return (
                  <circle
                    className="fleet-donut-segment"
                    data-tone={part.tone}
                    cx="50"
                    cy="50"
                    r={radius}
                    key={part.label}
                    strokeDasharray={`${length} ${circumference - length}`}
                    strokeDashoffset={-currentOffset}
                    tabIndex={0}
                    aria-label={`${part.label}: ${number.format(part.value)} riders`}
                    onPointerEnter={() => setHoveredPart(part.label)}
                    onPointerLeave={() => setHoveredPart(undefined)}
                    onFocus={() => setHoveredPart(part.label)}
                    onBlur={() => setHoveredPart(undefined)}
                  />
                );
              })}
          </svg>
          <div className="fleet-donut-center">
            <strong className="mono">{data ? number.format(total) : '—'}</strong>
            <span>riders</span>
          </div>
          <AnimatePresence>
            {activePart && (
              <motion.div
                className="fleet-distribution-tooltip"
                id="fleet-distribution-tooltip"
                role="tooltip"
                initial={reduce ? false : { opacity: 0, y: 4, scale: 0.96 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={reduce ? { opacity: 0 } : { opacity: 0, y: 3, scale: 0.97 }}
                transition={{ duration: reduce ? 0 : 0.18, ease: [0.22, 1, 0.36, 1] }}
              >
                <i data-tone={activePart.tone} aria-hidden="true" />
                <span>{activePart.label}</span>
                <strong className="mono">
                  {number.format(activePart.value)}
                </strong>
              </motion.div>
            )}
          </AnimatePresence>
        </div>
        <div className="fleet-legend">
          {parts.map((part) => (
            <div key={part.label}>
              <span className="fleet-legend-label">
                <i data-tone={part.tone} />
                {part.label}
              </span>
              <strong className="mono">{data ? number.format(part.value) : '—'}</strong>
            </div>
          ))}
        </div>
      </div>
      {!data && (
        <p className="fleet-distribution-note">Awaiting the operations snapshot.</p>
      )}
    </motion.section>
  );
}

export function OrdersTable() {
  const load = useCallback(
    async (signal: AbortSignal) =>
      (
        await apiClient.GET('/api/v1/orders', {
          params: { query: { page_size: 8 } },
          signal,
        })
      ).data,
    [],
  );
  const snapshot = useSnapshot('orders', load);
  return (
    <section className="panel operations-table" aria-label="Recent orders">
      <div className="panel-header">
        <div>
          <span className="section-eyebrow">LATEST ACTIVITY</span>
          <h2>Recent orders</h2>
        </div>
        <Link className="button subtle-action" to="/orders">
          All orders <ArrowUpRight size={14} aria-hidden="true" />
        </Link>
      </div>
      {!snapshot && (
        <DataState
          kind="loading"
          title="Loading recent orders"
          description="Fetching the latest operational activity."
        />
      )}
      {snapshot?.error && (
        <DataState
          kind="error"
          title="Recent orders are unavailable"
          description={requestErrorDescription(snapshot.error, 'orders')}
        />
      )}
      {snapshot?.data &&
        (snapshot.data.items.length === 0 ? (
          <DataState
            kind="empty"
            title="No orders yet"
            description="New orders will appear here as they enter the queue."
          />
        ) : (
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>Order</th>
                  <th>Zone</th>
                  <th>Status</th>
                  <th>ETA</th>
                  <th>SLA deadline</th>
                  <th>Mode</th>
                </tr>
              </thead>
              <tbody>
                {snapshot.data.items.map((order) => (
                  <tr key={order.id}>
                    <td>
                      <Link
                        className="entity-link mono"
                        to={`/orders?order_id=${order.id}`}
                      >
                        {order.order_code}
                      </Link>
                    </td>
                    <td>{order.delivery_address_label}</td>
                    <td>
                      <Status value={order.status} />
                    </td>
                    <td className="mono">
                      {order.eta_seconds == null
                        ? label(order.eta_status)
                        : `${number.format(order.eta_seconds / 60)} min`}
                    </td>
                    <td className="mono">{timestamp(order.sla_deadline_at)}</td>
                    <td>
                      <Status
                        value={order.is_simulated ? 'simulation' : 'live'}
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ))}
    </section>
  );
}

export function StoresTable() {
  const load = useCallback(
    async (signal: AbortSignal) =>
      (
        await apiClient.GET('/api/v1/stores', {
          params: { query: { page_size: 8 } },
          signal,
        })
      ).data,
    [],
  );
  const snapshot = useSnapshot('stores', load);
  return (
    <section className="panel operations-table" aria-label="Store load">
      <div className="panel-header">
        <div>
          <span className="section-eyebrow">NETWORK STATUS</span>
          <h2>Store load</h2>
        </div>
        <Link className="button subtle-action" to="/stores">
          All stores <ArrowUpRight size={14} aria-hidden="true" />
        </Link>
      </div>
      {!snapshot && (
        <DataState
          kind="loading"
          title="Loading store status"
          description="Fetching current store capacity."
        />
      )}
      {snapshot?.error && (
        <DataState
          kind="error"
          title="Store status is unavailable"
          description={requestErrorDescription(snapshot.error, 'store status')}
        />
      )}
      {snapshot?.data &&
        (snapshot.data.items.length === 0 ? (
          <DataState
            kind="empty"
            title="No stores available"
            description="Store capacity will appear here when the network is active."
          />
        ) : (
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>Store</th>
                  <th>Status</th>
                  <th>Load / capacity</th>
                </tr>
              </thead>
              <tbody>
                {snapshot.data.items.map((store) => (
                  <tr key={store.id}>
                    <td>
                      <Link className="entity-link" to={`/stores/${store.id}`}>
                        {store.name}
                      </Link>
                    </td>
                    <td>
                      <Status value={store.status} />
                    </td>
                    <td className="mono">
                      {store.current_load} / {store.load_capacity}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ))}
    </section>
  );
}

export function Overview() {
  const snapshot = useSnapshot('summary', loadSummary);
  const data = snapshot?.data;
  const [activeRun, setActiveRun] = useState<
    components['schemas']['SimulationRun'] | undefined
  >();
  const [starting, setStarting] = useState(false);
  const [stopping, setStopping] = useState(false);
  const [runError, setRunError] = useState('');
  const [now, setNow] = useState(() => new Date());
  const reduce = useReducedMotion();
  const startLock = useRef(false);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 60_000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void apiClient
      .GET('/api/v1/simulations', {
        params: { query: { page: 1, page_size: 20 } },
        signal: controller.signal,
      })
      .then(({ data: history }) => {
        if (!history) return;
        const newestFirst = [...history.items].sort(
          (left, right) =>
            new Date(right.created_at).getTime() -
            new Date(left.created_at).getTime(),
        );
        const run =
          newestFirst.find(
            (item) => item.status === 'running' || item.status === 'queued',
          ) ?? newestFirst[0];
        setActiveRun(run);
      })
      .catch((error) => {
        if (!controller.signal.aborted)
          setRunError(
            requestErrorDescription(
              error instanceof Error ? error.message : '',
              'simulation run',
            ),
          );
      });
    return () => controller.abort();
  }, []);

  const polledRunId = activeRun?.id;
  const polledRunStatus = activeRun?.status;
  useEffect(() => {
    if (!polledRunId) return;
    const runId = polledRunId;
    const polling = polledRunStatus === 'running' || polledRunStatus === 'queued';
    const controller = new AbortController();
    let pending = false;
    const refresh = () => {
      if (pending) return;
      pending = true;
      void apiClient
        .GET('/api/v1/simulations/{run_id}', {
          params: { path: { run_id: runId } },
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(10_000)]),
        })
        .then(({ data: run }) => {
          if (run && !controller.signal.aborted) {
            setActiveRun((current) => (
              current?.id === runId &&
              (current.status !== 'cancelled' || run.status === 'cancelled')
                ? run
                : current
            ));
          }
        })
        .catch(() => undefined)
        .finally(() => { pending = false; });
    };
    refresh();
    const timer = polling ? window.setInterval(refresh, 1_000) : undefined;
    return () => {
      controller.abort();
      window.clearInterval(timer);
    };
  }, [polledRunId, polledRunStatus]);

  async function startSimulation(preset: 'default' | 'simulation_2' = 'default') {
    if (startLock.current) return;
    startLock.current = true;
    setStarting(true);
    setRunError('');
    try {
      const { data: run } = await apiClient.POST('/api/v1/simulations', {
        params: { query: { mode: 'optimized' } },
        body: preset === 'simulation_2'
          ? simulation2Request
          : {
          preset: 'default',
          name: 'Bengaluru Live Control Room',
          store_count: 3,
          rider_count: 12,
          orders_per_day: 2160,
          sku_count: 40,
          scenario_duration_hours: 2,
          demand_profile: liveDemandProfile(2),
          baseline_policy: 'nearest_store_first_available_rider',
          include_demand_surge: true,
          include_rain_disruption: true,
          include_rider_shortage: false,
          include_store_stock_out: true,
          simulation_seconds_per_wall_second:
            LIVE_SIMULATION_SECONDS_PER_WALL_SECOND,
        },
      });
      if (!run) throw new Error('Simulation run is unavailable.');
      setActiveRun(run);
      setLiveHistory([]);
      invalidate('simulation', 'map', 'orders', 'stores', 'riders', 'summary');
    } catch (error) {
      setRunError(
        requestErrorDescription(
          error instanceof Error ? error.message : '',
          'simulation run',
        ),
      );
    } finally {
      startLock.current = false;
      setStarting(false);
    }
  }

  const active =
    activeRun?.status === 'running' || activeRun?.status === 'queued';
  async function stopSimulation() {
    if (!activeRun || !active || stopping) return;
    setStopping(true);
    setRunError('');
    try {
      const stopped = await stopSimulationRun(activeRun.id);
      setActiveRun((current) => current?.id === stopped.id ? stopped : current);
    } catch (error) {
      setRunError(
        requestErrorDescription(
          error instanceof Error ? error.message : '',
          'simulation run',
        ),
      );
    } finally {
      setStopping(false);
    }
  }

  const statusLabels = {
    queued: 'INITIALIZING',
    running: 'RUNNING',
    cancelled: 'STOPPED',
    failed: 'FAILED',
    completed: 'COMPLETED',
  };
  const runStatus = stopping ? 'STOPPING' : starting ? 'INITIALIZING'
    : activeRun ? statusLabels[activeRun.status] : 'IDLE';
  const liveMetrics = activeRun?.live_metrics;
  const kpi = liveMetrics ?? activeRun?.kpi_summary;
  const recentDisruptions =
    (activeRun?.disruptions ?? []).slice(-4).reverse();
  const [liveHistory, setLiveHistory] = useState<
    Array<{
      elapsed: number;
      delivered: number;
      eta: number;
      sla: number;
    }>
  >([]);
  const liveElapsed = activeRun?.elapsed_seconds ?? 0;
  const liveDelivered = kpi?.delivered_order_count ?? 0;
  const activeOrders = activeRun ? liveMetrics?.active_order_count : data?.active_order_count;
  const pendingOrders = activeRun ? liveMetrics?.pending_order_count : data?.pending_order_count;
  const busyRiders = activeRun ? liveMetrics?.busy_rider_count : data?.busy_rider_count;
  const availableRiders = activeRun ? liveMetrics?.available_rider_count : data?.available_rider_count;
  const offlineRiders = activeRun ? liveMetrics?.offline_rider_count : data?.offline_rider_count;
  const fleetPercent = activeRun ? liveMetrics?.rider_utilization_percent : data?.rider_utilization_percent;
  const fleetParts = [
    { name: 'Available', value: availableRiders ?? 0, fill: '#79ad8b' },
    { name: 'Busy', value: busyRiders ?? 0, fill: '#d2b66d' },
    ...(activeRun ? [{ name: 'On break', value: liveMetrics?.on_break_rider_count ?? 0, fill: '#89a6bb' }] : []),
    { name: 'Offline', value: offlineRiders ?? 0, fill: '#a8aea4' },
  ];
  const fleetTotal = fleetParts.reduce((total, part) => total + part.value, 0);
  const liveEta =
    kpi?.average_delivery_time_seconds == null
      ? 0
      : kpi.average_delivery_time_seconds / 60;
  const liveSla = kpi?.on_time_delivery_percent ?? 0;

  useEffect(() => {
    if (!activeRun) return;
    setLiveHistory((history) => {
      const next = {
        elapsed: liveElapsed,
        delivered: liveDelivered,
        eta: liveEta,
        sla: liveSla,
      };
      const last = history.at(-1);
      if (
        last &&
        last.elapsed === next.elapsed &&
        last.delivered === next.delivered
      )
        return history;
      return [...history, next].slice(-24);
    });
  }, [activeRun, liveElapsed, liveDelivered, liveEta, liveSla]);

  return (
    <div className="control-room">
      <header className="control-room-header">
        <div className="control-room-heading">
          <span className="control-room-kicker">
            <strong>HyperSpeed</strong>
            <span>Bengaluru</span>
          </span>
          <h1>Operations Control Room</h1>
        </div>
        <div className="control-room-status">
          <span className="control-room-clock">
            <Clock3 size={15} aria-hidden="true" />
            <span>
              <strong>{clockFormat.format(now)} IST</strong>
              <small>{dateFormat.format(now)}</small>
            </span>
          </span>
          <span className="control-room-state" data-active={active}>
            <i aria-hidden="true" />
            {runStatus}
          </span>
        </div>
      </header>

      <section
        className="control-stat-strip analytics-card-theme"
        aria-label="Live quick-commerce statistics"
      >
        {[
          {
            label: 'Active orders',
            value: activeOrders ?? 0,
            delta: `${number.format(pendingOrders ?? 0)} awaiting`,
            tone: 'ink',
            Icon: Package,
          },
          {
            label: 'Delivered',
            value: kpi?.delivered_order_count ?? 0,
            delta: kpi?.on_time_delivery_percent == null
              ? 'SLA pending'
              : `${number.format(kpi.on_time_delivery_percent)}% on time`,
            tone: 'mint',
            Icon: PackageCheck,
          },
          {
            label: 'Riders moving',
            value: busyRiders ?? 0,
            delta: `${number.format(availableRiders ?? 0)} available`,
            tone: 'lavender',
            Icon: Bike,
          },
          {
            label: 'Avg. delivery',
            value:
              kpi?.average_delivery_time_seconds == null
                ? '—'
                : `${number.format(kpi.average_delivery_time_seconds / 60)}m`,
            delta: `${number.format(kpi?.delayed_order_count ?? 0)} delayed`,
            Icon: Clock3,
          },
        ].map(({ label, value, delta, tone, Icon }) => (
          <Metric
            key={label}
            title={label}
            value={typeof value === 'number' ? number.format(value) : value}
            detail={delta}
            tone={tone}
            icon={<Icon size={18} aria-hidden="true" />}
          />
        ))}
      </section>

      <main className="control-room-grid" aria-label="Live operations control room">
        <section className="control-room-map" aria-label="Operations map">
          <LiveMap runId={activeRun?.id ?? null} />
        </section>

        <aside className="control-room-side">
          <section className="control-panel" aria-label="Simulation control">
            <div className="control-panel-header">
              <div>
                <span>SIMULATION CONTROL</span>
                <h2>Autonomous dispatch</h2>
              </div>
              {activeRun && (
                <strong className="control-run-mode">{activeRun.mode}</strong>
              )}
            </div>

            {active ? (
              <motion.button
                type="button"
                className="start-live-button stop-live-button"
                data-flow-action
                data-button-tone="danger"
                disabled={stopping}
                onClick={() => void stopSimulation()}
              >
                <FlowButtonContent icon={<Square size={16} fill="currentColor" />}>
                  {stopping ? 'Stopping simulation' : 'Stop simulation'}
                </FlowButtonContent>
              </motion.button>
            ) : (
              <motion.button
                type="button"
                className="start-live-button"
                data-flow-action
                disabled={starting || stopping}
                onClick={() => void startSimulation()}
                whileTap={reduce || starting ? undefined : { scale: 0.985 }}
              >
                <FlowButtonContent icon={starting
                  ? <RefreshCw size={18} className="control-spin" />
                  : <Play size={18} fill="currentColor" />}
                >
                  {starting ? 'Initializing' : 'Start live simulation'}
                </FlowButtonContent>
              </motion.button>
            )}

            {!active && (
              <button
                className="button"
                data-flow-action
                data-button-tone="primary"
                type="button"
                disabled={starting || stopping}
                onClick={() => void startSimulation('simulation_2')}
              >
                <FlowButtonContent>Start Simulation 2</FlowButtonContent>
              </button>
            )}

            {activeRun && (
              <div className="control-run-progress">
                <div className="control-progress-meta">
                  <span>{activeRun.scenario?.name ?? 'Live run'}</span>
                  <strong>{number.format(activeRun.progress_percent)}%</strong>
                </div>
                <progress
                  value={activeRun.progress_percent}
                  max={100}
                  aria-label="Simulation progress"
                />
                <div className="control-progress-details">
                  <span>
                    <strong>{activeRun.elapsed_seconds.toLocaleString('en-IN')}</strong>
                    <small>simulated seconds</small>
                  </span>
                  <span>
                    <strong>{kpi?.delivered_order_count ?? '—'}</strong>
                    <small>delivered</small>
                  </span>
                </div>
                {activeRun.scenario?.preset === 'simulation_2' && (
                  <div className="filters">
                    <Link to={`/orders?run_id=${activeRun.id}`}>Simulation 2 orders</Link>
                    <Link to={`/stores?run_id=${activeRun.id}`}>Simulation 2 stores</Link>
                  </div>
                )}
                <span className="control-run-id mono" title={activeRun.id}>
                  RUN {activeRun.id.slice(0, 8)}
                </span>
              </div>
            )}

            {runError && (
              <p className="control-run-error" role="alert">{runError}</p>
            )}
          </section>

          <section className="control-event-feed" aria-label="Simulation events">
            <div className="control-panel-header">
              <div>
                <span>LIVE TIMELINE</span>
                <h2>Operational events</h2>
              </div>
              <Activity size={16} aria-hidden="true" />
            </div>
            {recentDisruptions.length === 0 ? (
              <p className="control-feed-empty">
                {activeRun
                  ? 'No disruption events have been returned by the backend.'
                  : 'Start a simulation to receive backend events.'}
              </p>
            ) : (
              <ol>
                {recentDisruptions.map((event) => (
                  <li key={event.id}>
                    <i aria-hidden="true" />
                    <div>
                      <strong>{event.disruption_type.replaceAll('_', ' ')}</strong>
                      <p>{event.action_taken}</p>
                      <time className="mono">{timestamp(event.occurred_at)}</time>
                    </div>
                  </li>
                ))}
              </ol>
            )}
          </section>

          {activeRun?.dispatch_sample && (
            <section className="control-dispatch" aria-label="Representative dispatch">
              <span>REPRESENTATIVE DISPATCH</span>
              <strong>
                {activeRun.dispatch_sample.route.order_ids.length} orders ·{' '}
                {activeRun.dispatch_sample.route.stops.length} stops
              </strong>
              {activeRun.dispatch_sample.decision_reasons[0] && (
                <p>{activeRun.dispatch_sample.decision_reasons[0].message}</p>
              )}
            </section>
          )}
        </aside>
      </main>
      <section className="control-room-analytics" aria-label="Live operations analytics">
        <article className="control-chart-card control-chart-deliveries">
          <div className="control-chart-heading">
            <div>
              <span>DELIVERED ORDERS</span>
              <h2>Delivery throughput</h2>
            </div>
            <strong>{number.format(kpi?.delivered_order_count ?? 0)}</strong>
          </div>
          <div className="control-chart-body">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={liveHistory} margin={{ top: 8, right: 4, bottom: 0, left: -22 }}>
                <defs>
                  <linearGradient id="deliveryFill" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#68a67d" stopOpacity={0.28} />
                    <stop offset="100%" stopColor="#68a67d" stopOpacity={0.02} />
                  </linearGradient>
                </defs>
                <CartesianGrid stroke="#edf0e9" vertical={false} />
                <XAxis dataKey="elapsed" hide />
                <YAxis tick={{ fill: '#9aa095', fontSize: 8 }} axisLine={false} tickLine={false} />
                <Tooltip
                  contentStyle={{
                    borderRadius: 10,
                    border: '1px solid #e4e7df',
                    background: '#fff',
                    fontSize: 10,
                  }}
                />
                <Area
                  type="monotone"
                  dataKey="delivered"
                  stroke="#4f8061"
                  strokeWidth={2}
                  fill="url(#deliveryFill)"
                  isAnimationActive={!reduce}
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </article>

        <article
          className="control-chart-card control-chart-fleet"
          aria-label={`Fleet capacity: ${fleetParts.map(({ name, value }) => `${name} ${value}`).join(', ')}`}
        >
          <div className="control-chart-heading">
            <div>
              <span>RIDER FLEET</span>
              <h2>Capacity split</h2>
            </div>
            <strong title="Busy riders as a share of the on-duty fleet">{fleetPercent == null ? '\u2014' : `${number.format(fleetPercent)}%`}</strong>
          </div>
          <div className="control-chart-body">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={fleetParts}
                layout="vertical"
                margin={{ top: 4, right: 12, bottom: 4, left: -18 }}
              >
                <XAxis type="number" domain={[0, Math.max(1, fleetTotal)]} hide />
                <YAxis
                  type="category"
                  dataKey="name"
                  width={58}
                  tick={{ fill: '#747a70', fontSize: 9 }}
                  axisLine={false}
                  tickLine={false}
                />
                <Tooltip
                  cursor={{ fill: '#f4f5f1' }}
                  contentStyle={{
                    borderRadius: 10,
                    border: '1px solid #e4e7df',
                    background: '#fff',
                    fontSize: 10,
                  }}
                />
                <Bar
                  dataKey="value"
                  radius={[0, 6, 6, 0]}
                  isAnimationActive={!reduce}
                  animationDuration={240}
                >
                  <LabelList dataKey="value" position="right" fill="#747a70" fontSize={10} />
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </article>

        <article className="control-chart-card control-chart-sla">
          <div className="control-chart-heading">
            <div>
              <span>SLA PERFORMANCE</span>
              <h2>On-time delivery</h2>
            </div>
          </div>
          <div className="control-gauge">
            <ResponsiveContainer width="100%" height="100%">
              <RadialBarChart
                cx="50%"
                cy="58%"
                innerRadius="62%"
                outerRadius="92%"
                startAngle={210}
                endAngle={-30}
                barSize={8}
                data={[{ value: kpi?.on_time_delivery_percent ?? 0 }]}
              >
                <RadialBar dataKey="value" cornerRadius={8} fill="#68a67d" background />
              </RadialBarChart>
            </ResponsiveContainer>
            <strong>{number.format(kpi?.on_time_delivery_percent ?? 0)}%</strong>
          </div>
        </article>

        <article className="control-chart-card control-chart-eta">
          <div className="control-chart-heading">
            <div>
              <span>ETA RELIABILITY</span>
              <h2>Average delivery time</h2>
            </div>
            <strong>
              {kpi?.average_delivery_time_seconds == null
                ? '—'
                : `${number.format(kpi.average_delivery_time_seconds / 60)} min`}
            </strong>
          </div>
          <div className="control-chart-body">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={liveHistory} margin={{ top: 8, right: 4, bottom: 0, left: -22 }}>
                <CartesianGrid stroke="#edf0e9" vertical={false} />
                <XAxis dataKey="elapsed" hide />
                <YAxis tick={{ fill: '#9aa095', fontSize: 8 }} axisLine={false} tickLine={false} />
                <Tooltip
                  contentStyle={{
                    borderRadius: 10,
                    border: '1px solid #e4e7df',
                    background: '#fff',
                    fontSize: 10,
                  }}
                />
                <Line
                  type="monotone"
                  dataKey="eta"
                  stroke="#b89a55"
                  strokeWidth={2}
                  dot={false}
                  isAnimationActive={!reduce}
                />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </article>
      </section>
    </div>
  );
}
