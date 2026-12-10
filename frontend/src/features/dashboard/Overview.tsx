import { useCallback, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { Activity, Bike, Package, Store, Zap } from 'lucide-react';
import { Link } from 'react-router-dom';
import { apiClient } from '../../api/client';
import { invalidate, loadSummary, useSnapshot } from '../../api/operationsFeed';
import { label, Status, timestamp } from '../../app/ui';
import type { components } from '../../types/api';
import { LiveMap } from '../live-map/LiveMap';
import { DispatchResults } from './DispatchResults';
import { OrderTrend } from './OrderTrend';

type Summary = components['schemas']['DashboardSummaryResponse'];
type DispatchPlan = components['schemas']['DispatchPlan'];
type Tab = 'Orders' | 'Stores' | 'Dispatch';
const tabs: Tab[] = ['Orders', 'Stores', 'Dispatch'];
const number = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 1 });
const cards = [
  {
    title: 'Active orders',
    key: 'active_order_count',
    Icon: Package,
    tone: 'violet',
  },
  {
    title: 'Available riders',
    key: 'available_rider_count',
    Icon: Bike,
    tone: 'cyan',
  },
  { title: 'Open stores', key: 'open_store_count', Icon: Store, tone: 'gold' },
  {
    title: 'SLA at risk',
    key: 'sla_at_risk_order_count',
    Icon: Activity,
    tone: 'violet',
  },
] as const;

export function OverviewMetrics({
  data,
  previous,
}: {
  data?: Summary;
  previous?: Summary;
}) {
  const reduce = useReducedMotion();
  return (
    <div className="metrics">
      {cards.map(({ title, key, Icon, tone }, index) => {
        const delta =
          data && previous?.data_mode === data.data_mode
            ? data[key] - previous[key]
            : null;
        const details =
          data &&
          [
            <>
              {number.format(data.pending_order_count)} pending ·{' '}
              {number.format(data.orders_per_hour)} placed in the past hour
            </>,
            <>
              {number.format(data.busy_rider_count)} busy ·{' '}
              {number.format(data.offline_rider_count)} offline
            </>,
            <>{number.format(data.busy_store_count)} busy</>,
            <>{number.format(data.delayed_order_count)} breached</>,
          ][index];
        return (
          <motion.section
            className="panel overview-metric"
            data-tone={tone}
            key={key}
            initial={reduce ? false : { opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{
              duration: reduce ? 0 : 0.22,
              delay: reduce ? 0 : index * 0.055,
            }}
          >
            <div className="metric-label">
              <Icon size={15} aria-hidden="true" />
              <h2>{title}</h2>
              <span
                className="delta-badge mono"
                title="Change since the previous refresh"
              >
                {delta === null
                  ? '—'
                  : `${delta > 0 ? '+' : ''}${number.format(delta)}`}
              </span>
            </div>
            <strong className="mono">
              {data ? number.format(data[key]) : '—'}
            </strong>
            <p className="muted">{details ?? '—'}</p>
          </motion.section>
        );
      })}
    </div>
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
    <section className="panel" aria-label="Recent orders">
      <div className="panel-header">
        <h2>Recent orders</h2>
        <Link className="button" to="/orders">
          All orders
        </Link>
      </div>
      {!snapshot && (
        <p className="notice" role="status">
          Loading orders…
        </p>
      )}
      {snapshot?.error && (
        <p className="notice error" role="alert">
          {snapshot.error}
        </p>
      )}
      {snapshot?.data &&
        (snapshot.data.items.length === 0 ? (
          <p className="notice">No orders yet.</p>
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
    <section className="panel" aria-label="Store load">
      <div className="panel-header">
        <h2>Store load</h2>
        <Link className="button" to="/stores">
          All stores
        </Link>
      </div>
      {!snapshot && (
        <p className="notice" role="status">
          Loading stores…
        </p>
      )}
      {snapshot?.error && (
        <p className="notice error" role="alert">
          {snapshot.error}
        </p>
      )}
      {snapshot?.data &&
        (snapshot.data.items.length === 0 ? (
          <p className="notice">No stores yet.</p>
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
  const reduce = useReducedMotion();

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
        error instanceof Error
          ? error.message
          : 'Dispatch optimization failed.',
      );
    } finally {
      setOptimizing(false);
    }
  }

  return (
    <div className="stack overview">
      <header className="overview-banner">
        <img
          src="/ops-banner.png"
          alt=""
          className="overview-banner-image"
          onError={(event) => {
            event.currentTarget.hidden = true;
          }}
        />
        <div className="overview-banner-shade" aria-hidden="true" />
        <div className="overview-banner-content">
          <div>
            <h1>Overview</h1>
            <p className="muted">Bengaluru dispatch operations</p>
          </div>
          <button
            type="button"
            className="primary"
            disabled={optimizing}
            onClick={() => void optimize()}
          >
            <Zap size={16} aria-hidden="true" />{' '}
            {optimizing ? 'Optimizing…' : 'Run Dispatch Optimize'}
          </button>
        </div>
      </header>
      <OverviewMetrics data={data} previous={snapshot?.previousData} />
      {!snapshot && (
        <p className="notice" role="status">
          Loading dashboard summary…
        </p>
      )}
      {snapshot?.error && (
        <p className="notice error" role="alert">
          {snapshot.error}
        </p>
      )}
      <OrderTrend />
      <div className="toolbar overview-table-tabs">
        <div className="segments" role="tablist" aria-label="Overview data">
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
        {data && (
          <span className="chart-meta">
            <Status value={data.data_mode} />{' '}
            <time className="mono muted" dateTime={data.last_updated_at}>
              {timestamp(data.last_updated_at)}
            </time>
          </span>
        )}
      </div>
      <div
        role="tabpanel"
        id="overview-table-panel"
        aria-labelledby={`overview-tab-${tab}`}
        tabIndex={0}
      >
        <AnimatePresence mode="wait" initial={false}>
          <motion.div
            key={tab}
            initial={reduce ? false : { opacity: 0, y: 4 }}
            animate={{ opacity: 1, y: 0 }}
            exit={reduce ? undefined : { opacity: 0 }}
            transition={{ duration: reduce ? 0 : 0.14 }}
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
      <div className="overview-support">
        <section className="panel">
          <div className="panel-header">
            <h2>Active order SLA health</h2>
          </div>
          <dl className="sla-health">
            <div>
              <dt>
                <span data-status="live" className="pill">
                  Within SLA
                </span>
              </dt>
              <dd className="mono">{data?.sla_within_order_count ?? '—'}</dd>
            </div>
            <div>
              <dt>
                <span data-status="at_risk" className="pill">
                  At Risk
                </span>
              </dt>
              <dd className="mono">{data?.sla_at_risk_order_count ?? '—'}</dd>
            </div>
            <div>
              <dt>
                <span data-status="breached" className="pill">
                  Breached
                </span>
              </dt>
              <dd className="mono">{data?.delayed_order_count ?? '—'}</dd>
            </div>
          </dl>
          <p className="notice">
            Average ETA{' '}
            <strong className="mono">
              {data?.average_eta_seconds == null
                ? '—'
                : `${number.format(data.average_eta_seconds / 60)} min`}
            </strong>
          </p>
        </section>
        <div className="overview-map">
          <LiveMap />
        </div>
      </div>
    </div>
  );
}
