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
  Info,
  Package,
  Store,
} from 'lucide-react';
import { Link } from 'react-router-dom';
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
import { ApiHealth } from './ApiHealth';
import { DispatchResults } from './DispatchResults';
import { OrderTrend } from './OrderTrend';

type Summary = components['schemas']['DashboardSummaryResponse'];
type OrderRecord = components['schemas']['Order'];
type OrderTimestamp = Pick<OrderRecord, 'placed_at'>;
type DispatchPlan = components['schemas']['DispatchPlan'];
type Tab = 'Orders' | 'Stores' | 'Dispatch';
const tabs: Tab[] = ['Orders', 'Stores', 'Dispatch'];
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

function FleetDistribution({ data }: { data?: Summary }) {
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

function OrdersTable() {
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

function StoresTable() {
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
  const [tab, setTab] = useState<Tab>('Orders');
  const [plan, setPlan] = useState<DispatchPlan>();
  const [optimizing, setOptimizing] = useState(false);
  const [dispatchError, setDispatchError] = useState('');
  const [now, setNow] = useState(() => new Date());
  const reduce = useReducedMotion();

  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 60_000);
    return () => window.clearInterval(timer);
  }, []);

  async function optimize() {
    setDispatchError('');
    setOptimizing(true);
    setTab('Dispatch');
    try {
      const { data } = await apiClient.POST('/api/v1/dispatch/optimize', {
        body: { mode: 'optimized', order_ids: [] },
      });
      if (!data) throw new Error('Dispatch plan is unavailable.');
      setPlan(data);
      invalidate('map', 'orders', 'stores', 'riders', 'summary');
    } catch (error) {
      setDispatchError(
        requestErrorDescription(
          error instanceof Error ? error.message : '',
          'dispatch optimization',
        ),
      );
    } finally {
      setOptimizing(false);
    }
  }

  return (
    <div className="ops-overview">
      <section className="ops-intro">
        <div>
          <span className="ops-eyebrow">BENGALURU · OPERATIONS</span>
          <h1>Operations overview</h1>
          <p>Live order flow, fulfillment capacity and service health.</p>
        </div>
        <div className="ops-intro-state">
          <span className="ops-state-mark" aria-hidden="true" />
          <span>
            <strong>
              {data?.data_mode === 'live'
                ? 'Live operations'
                : data?.data_mode === 'simulation'
                  ? 'Simulation mode'
                  : data?.data_mode === 'degraded'
                    ? 'Degraded data'
                    : 'Awaiting snapshot'}
            </strong>
            <small>
              {dateFormat.format(now)} · {clockFormat.format(now)} IST
              {data?.last_updated_at
                ? ` · Updated ${timestamp(data.last_updated_at)}`
                : ' · Bengaluru'}
            </small>
          </span>
        </div>
      </section>

      <div className="ops-control-row">
        <div className="ops-control-label">Activity</div>
        <div
          className="ops-segmented"
          role="tablist"
          aria-label="Operations data"
        >
          {tabs.map((item, index) => (
            <button
              key={item}
              id={`overview-tab-${item}`}
              role="tab"
              aria-controls="overview-table-panel"
              aria-selected={tab === item}
              tabIndex={tab === item ? 0 : -1}
              onClick={() => setTab(item)}
              onKeyDown={(event) => {
                const destinations: Record<string, number> = {
                  ArrowLeft: (index + tabs.length - 1) % tabs.length,
                  ArrowRight: (index + 1) % tabs.length,
                  Home: 0,
                  End: tabs.length - 1,
                };
                const destination = destinations[event.key];
                if (destination === undefined) return;
                const next = tabs[destination];
                if (!next) return;
                event.preventDefault();
                setTab(next);
                document.getElementById(`overview-tab-${next}`)?.focus();
              }}
            >
              {item}
            </button>
          ))}
        </div>
        <div className="ops-control-actions">
          <Link className="ops-open-orders flow-button" to="/orders">
            <span className="flow-button-label">Open orders</span>
            <span className="flow-button-arrow" aria-hidden="true">
              <ArrowRight size={15} />
            </span>
          </Link>
          <button
            type="button"
            className="ops-optimize flow-button"
            disabled={optimizing}
            onClick={() => void optimize()}
          >
            <span className="flow-button-label">
              {optimizing ? 'Optimizing…' : 'Optimize dispatch'}
            </span>
            <span className="flow-button-arrow" aria-hidden="true">
              <ArrowRight size={15} />
            </span>
          </button>
        </div>
      </div>

      <OverviewMetrics data={data} previous={snapshot?.previousData} />

      {!snapshot && (
        <DataState
          kind="loading"
          compact
          title="Connecting to operations data"
          description="Live KPIs and activity will appear when the service responds."
        />
      )}
      {snapshot?.error && (
        <DataState
          kind="error"
          compact
          title={
            data
              ? 'Showing the last available snapshot'
              : 'Current operations data is unavailable'
          }
          description={
            data
              ? `The latest refresh failed. ${requestErrorDescription(snapshot.error, 'dashboard data')}`
              : requestErrorDescription(snapshot.error, 'dashboard data')
          }
        />
      )}

      <FleetUtilization data={data} />

      <section className="ops-chart-section" aria-label="Order analytics">
        <OrderTrend />
      </section>

      <section className="ops-analytics-grid" aria-label="Fleet analytics">
        <DemandHeatmap />
        <FleetDistribution data={data} />
      </section>

      <section className="ops-operations" aria-labelledby="operations-title">
        <div className="ops-section-heading">
          <div>
            <span className="ops-eyebrow">FULFILLMENT</span>
            <h2 id="operations-title">Operations</h2>
            <p>Recent orders, store capacity and dispatch decisions.</p>
          </div>
        </div>
        <div className="overview-operations-grid">
          <div
            role="tabpanel"
            id="overview-table-panel"
            aria-labelledby={`overview-tab-${tab}`}
            tabIndex={0}
          >
            <AnimatePresence mode="wait" initial={false}>
              <motion.div
                key={tab}
                initial={reduce ? false : { opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={reduce ? undefined : { opacity: 0, y: -4 }}
                transition={{ duration: reduce ? 0 : 0.2 }}
              >
                {tab === 'Orders' && <OrdersTable />}
                {tab === 'Stores' && <StoresTable />}
                {tab === 'Dispatch' && (
                  <DispatchResults
                    plan={plan}
                    pending={optimizing}
                    error={dispatchError}
                  />
                )}
              </motion.div>
            </AnimatePresence>
          </div>
          <aside className="overview-operations-aside">
            <div className="overview-map">
              <LiveMap />
            </div>
            <ApiHealth description="Database, cache and routing providers" />
          </aside>
        </div>
      </section>

    </div>
  );
}
