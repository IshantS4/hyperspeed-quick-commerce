import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowRight, SlidersHorizontal } from 'lucide-react';
import { ApiRequestError, apiClient } from '../../api/client';
import { useSnapshot } from '../../api/operationsFeed';
import {
  DataState,
  Pager,
  Status,
  label,
  requestErrorDescription,
  timestamp,
} from '../../app/ui';
import type { components, operations } from '../../types/api';
import { DispatchAlerts } from '../simulation/DispatchAlerts';
import { OrderCard } from './OrderCard';
import { PlaceOrder } from './PlaceOrder';

type Order = components['schemas']['Order'];
type OrderPage = components['schemas']['PaginationEnvelope_Order_'];
type Query = NonNullable<
  operations['list_orders_api_v1_orders_get']['parameters']['query']
>;
const ORDER_STATUSES = [
  'placed',
  'accepted',
  'picking',
  'ready_for_dispatch',
  'assigned',
  'picked_up',
  'out_for_delivery',
  'delivered',
  'cancelled',
] as const satisfies readonly Order['status'][];
const SLA_STATES = [
  'within_sla',
  'at_risk',
  'breached',
] as const satisfies readonly components['schemas']['SlaState'][];
const PAGE_SIZE = 25;
type OrderSource = 'auto' | 'all' | 'live' | 'simulation';
type OrderResult = OrderPage & {
  runId?: string;
  simulationTime?: string;
  dispatch_alerts?: components['schemas']['SimulationDispatchAlert'][];
  sku_names?: Record<string, string>;
  rider_names?: Record<string, string>;
};

function Countdown({ order, simulationTime }: { order: Order; simulationTime?: string }) {
  const [now, setNow] = useState(Date.now);
  const active = order.status !== 'delivered' && order.status !== 'cancelled';
  useEffect(() => {
    if (!active || simulationTime) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [active, simulationTime]);
  if (!active) return '—';
  const reference = simulationTime ? Date.parse(simulationTime) : now;
  const seconds = Math.ceil((Date.parse(order.sla_deadline_at) - reference) / 1000);
  const remaining = Math.abs(seconds);
  const duration = `${Math.floor(remaining / 60)}:${String(remaining % 60).padStart(2, '0')}`;
  return (
    <time
      className="mono"
      dateTime={order.sla_deadline_at}
      title={timestamp(order.sla_deadline_at)}
    >
      {seconds < 0 ? `+${duration} elapsed` : duration}
    </time>
  );
}

function EntityLink({ path, id }: { path: string; id: string | null }) {
  return id ? (
    <Link className="entity-link mono" to={path} title={id}>
      {id.slice(0, 8)}
    </Link>
  ) : (
    '—'
  );
}

export function OrdersTable({
  orders,
  runId,
  simulationTime,
  skuNames,
  riderNames,
  onOpenOrder,
}: {
  orders: Order[];
  runId?: string;
  simulationTime?: string;
  skuNames?: Record<string, string>;
  riderNames?: Record<string, string>;
  onOpenOrder?: (order: Order) => void;
}) {
  const runQuery = runId ? `&run_id=${runId}` : '';
  return (
    <div className="table-scroll">
      <table aria-label="Orders">
        <thead>
          <tr>
            {[
              'Order',
              'Zone',
              'Items',
              'Status',
              'Mode',
              'Store',
              'Rider',
              'Batch',
              'Customer ETA',
              'SLA countdown',
            ].map((heading) => (
              <th key={heading} scope="col">
                {heading}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {orders.map((order) => (
            <tr key={order.id}>
              <td>
                <Link
                  className="entity-link mono"
                  to={`/orders?order_id=${order.id}${runQuery}`}
                  aria-haspopup={onOpenOrder ? 'dialog' : undefined}
                  onClick={(event) => {
                    if (!onOpenOrder || event.button !== 0 ||
                      event.metaKey || event.altKey || event.ctrlKey || event.shiftKey) return;
                    event.preventDefault();
                    onOpenOrder(order);
                  }}
                >
                  {order.order_code}
                </Link>
              </td>
              <td>{order.delivery_address_label}</td>
              <td>
                {skuNames && Object.keys(skuNames).length
                  ? order.items.map((item) => `${item.quantity} × ${skuNames[item.sku_id] ?? item.sku_id}`).join(', ')
                  : order.items.reduce((sum, item) => sum + item.quantity, 0)}
              </td>
              <td>
                <Status value={order.status} />
              </td>
              <td>
                <Status value={order.is_simulated ? 'simulation' : 'live'} />
              </td>
              <td>
                {runId ? (
                  <span className="mono">{order.assigned_store_id?.slice(0, 8) ?? '\u2014'}</span>
                ) : (
                  <EntityLink
                    path={`/stores/${order.assigned_store_id}`}
                    id={order.assigned_store_id}
                  />
                )}
              </td>
              <td>
                {runId ? (
                  <span>{order.assigned_rider_id
                    ? riderNames?.[order.assigned_rider_id] ?? order.assigned_rider_id.slice(0, 8)
                    : '\u2014'}</span>
                ) : (
                  <EntityLink
                    path={`/riders/${order.assigned_rider_id}`}
                    id={order.assigned_rider_id}
                  />
                )}
              </td>
              <td>
                <EntityLink
                  path={`/live-map?order_id=${order.id}${runQuery}`}
                  id={order.batch_id}
                />
              </td>
              <td>
                {order.predicted_eta_at ? (
                  <time className="mono" dateTime={order.predicted_eta_at}>
                    {timestamp(order.predicted_eta_at)}
                  </time>
                ) : (
                  <Status value={order.eta_status} />
                )}
              </td>
              <td>
                <Countdown order={order} simulationTime={simulationTime} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function Orders({
  orderId,
  runId: linkedRunId = null,
}: {
  orderId: string | null;
  runId?: string | null;
}) {
  const navigate = useNavigate();
  const [source, setSource] = useState<OrderSource>('auto');
  const [filters, setFilters] = useState<Query>({ page: 1 });
  const [zoneInput, setZoneInput] = useState('');
  const [placing, setPlacing] = useState(false);
  const [formMounted, setFormMounted] = useState(false);
  const [openedOrder, setOpenedOrder] = useState<Order>();

  const discoverRun = !linkedRunId && !orderId && (source === 'auto' || source === 'simulation');
  const loadRun = useCallback(async (signal: AbortSignal) => {
    if (!discoverRun) return;
    const { data } = await apiClient.GET('/api/v1/simulations', {
      params: { query: { page_size: 20 } },
      signal,
    });
    return data?.items.find((run) => run.status === 'running') ??
      data?.items.find((run) => run.status === 'queued') ??
      data?.items.find((run) => run.status === 'completed' || run.status === 'cancelled');
  }, [discoverRun]);
  const runSnapshot = useSnapshot('simulation', loadRun, discoverRun ? 3_000 : undefined);
  const discoveredRun = runSnapshot?.data;
  const runId = orderId || source === 'auto' || source === 'simulation'
    ? linkedRunId ?? discoveredRun?.id
    : undefined;
  const runStatus = discoveredRun?.status;
  const selectedSource = source === 'auto' ? (runId ? 'simulation' : 'all') : source;

  const load = useCallback(
    async (signal: AbortSignal): Promise<OrderResult | undefined> => {
      if (runId) {
        try {
          const { data } = await apiClient.GET('/api/v1/simulations/{run_id}/orders', {
            params: {
              path: { run_id: runId },
              query: { ...filters, page_size: orderId ? 1 : PAGE_SIZE, order_id: orderId ?? undefined },
            },
            signal,
          });
          if (data) return { ...data, runId, simulationTime: data.simulation_time };
        } catch (error) {
          if (!(error instanceof ApiRequestError) || error.status !== 404 || linkedRunId) {
            throw error;
          }
          if (runStatus === 'queued' || runStatus === 'running') {
            return { runId, items: [], total: 0, page: 1, page_size: PAGE_SIZE };
          }
        }
      }
      if (orderId) {
        const { data } = await apiClient.GET('/api/v1/orders/{order_id}', {
          signal,
          params: { path: { order_id: orderId } },
        });
        return data && { items: [data], total: 1, page: 1, page_size: 1 };
      }
      return (
        await apiClient.GET('/api/v1/orders', {
          signal,
          params: {
            query: {
              ...filters,
              page_size: PAGE_SIZE,
              is_simulated: selectedSource === 'all' ? undefined : selectedSource === 'simulation',
            },
          },
        })
      ).data;
    },
    [filters, linkedRunId, orderId, runId, runStatus, selectedSource],
  );

  const snapshot = useSnapshot(runId ? 'simulation' : 'orders', load, runId ? 1_000 : undefined);
  const results = snapshot?.data ?? snapshot?.previousData;
  const selectedOrderId = openedOrder?.id ?? orderId;
  const selectedOrder = results?.items.find((order) => order.id === selectedOrderId) ?? openedOrder;
  const ordersPath = linkedRunId ? `/orders?run_id=${linkedRunId}` : '/orders';
  const update = (query: Query) =>
    setFilters((current) => ({ ...current, ...query, page: 1 }));
  return (
    <>
      <div className="toolbar">
        {orderId ? (
          <Link className="button" to={ordersPath}>
            All orders
          </Link>
        ) : (
          <div className="segments" aria-label="Order source">
            {([
              ['all', 'All orders'],
              ['live', 'Live'],
              ['simulation', 'Simulation'],
            ] as const).map(([value, label]) => (
              <button
                key={value}
                aria-pressed={selectedSource === value}
                onClick={() => {
                  setSource(value);
                  update({});
                }}
              >
                {label}
              </button>
            ))}

          </div>
        )}
        <button
          className="primary flow-button"
          onClick={() => {
            setFormMounted(true);
            setPlacing(true);
          }}
        >
          <span className="flow-button-label">Place Test Order</span>
          <span className="flow-button-arrow" aria-hidden="true">
            <ArrowRight size={15} />
          </span>
        </button>
      </div>
      {!orderId && (
        <form
          className="filters"
          onSubmit={(event) => {
            event.preventDefault();
            update({ zone: zoneInput.trim() || undefined });
          }}
        >
          <SlidersHorizontal size={16} aria-hidden="true" />
          <label>
            Status{' '}
            <select
              value={filters.status ?? ''}
              onChange={(event) =>
                update({
                  status: (event.target.value as Order['status']) || undefined,
                })
              }
            >
              <option value="">All statuses</option>
              {ORDER_STATUSES.map((value) => (
                <option key={value} value={value}>
                  {label(value)}
                </option>
              ))}
            </select>
          </label>
          <label>
            SLA{' '}
            <select
              value={filters.sla_state ?? ''}
              onChange={(event) =>
                update({
                  sla_state:
                    (event.target.value as components['schemas']['SlaState']) ||
                    undefined,
                })
              }
            >
              <option value="">All states</option>
              {SLA_STATES.map((value) => (
                <option key={value} value={value}>
                  {label(value)}
                </option>
              ))}
            </select>
          </label>
          <label>
            Zone{' '}
            <input
              value={zoneInput}
              onChange={(event) => setZoneInput(event.target.value)}
              placeholder="Delivery zone"
            />
          </label>
          <button type="submit">Apply zone</button>
        </form>
      )}
      {snapshot?.error && (
        <DataState
          kind="error"
          compact
          title="Orders are unavailable"
          description={requestErrorDescription(snapshot.error, 'orders')}
        />
      )}
      <DispatchAlerts key={results?.runId} title="Order reassignment alerts" alerts={results?.dispatch_alerts} />
      <section className="panel table-panel orders-table-panel">
        <div className="panel-header screen-data-heading">
          <div>
            <span className="screen-section-kicker">
              {orderId ? 'ORDER DETAIL' : 'FULFILLMENT QUEUE'}
            </span>
            <h2>{orderId ? 'Selected order' : results?.runId ? 'Simulation orders' : 'Order activity'}</h2>
            <p>
              {results
                ? `${results.total} ${results.total === 1 ? 'order' : 'orders'} in the current result`
                : 'Review order status, SLA commitments, and delivery assignments.'}
            </p>
          </div>
          {results && (
            <span className="screen-count-chip">
              <strong>{results.total}</strong>
              <span>{results.total === 1 ? 'order' : 'orders'}</span>
            </span>
          )}
        </div>
        <OrdersTable
          orders={results?.items ?? []}
          runId={results?.runId}
          simulationTime={results?.simulationTime}
          skuNames={results?.sku_names}
          riderNames={results?.rider_names}
          onOpenOrder={setOpenedOrder}
        />
        {!snapshot && (
          <p className="notice" role="status">
            Loading orders…
          </p>
        )}
        {results?.items.length === 0 && (
          <p className="notice">No matching orders.</p>
        )}
        {!orderId && results && (
          <Pager
            page={results.page}
            size={results.page_size}
            total={results.total}
            change={(page) => setFilters((current) => ({ ...current, page }))}
          />
        )}
      </section>
      {formMounted && (
        <PlaceOrder open={placing} close={() => setPlacing(false)} />
      )}
      {selectedOrder && (
        <OrderCard
          key={selectedOrder.id}
          order={selectedOrder}
          runId={results?.runId}
          skuNames={results?.sku_names}
          riderName={selectedOrder.assigned_rider_id
            ? results?.rider_names?.[selectedOrder.assigned_rider_id]
            : undefined}
          onClose={() => {
            setOpenedOrder(undefined);
            if (orderId) navigate(ordersPath, { replace: true });
          }}
        />
      )}
    </>
  );
}
