import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, SlidersHorizontal } from 'lucide-react';
import { apiClient } from '../../api/client';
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

function Countdown({ order }: { order: Order }) {
  const [now, setNow] = useState(Date.now);
  const active = order.status !== 'delivered' && order.status !== 'cancelled';
  useEffect(() => {
    if (!active) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [active]);
  if (!active) return '—';
  const seconds = Math.ceil((Date.parse(order.sla_deadline_at) - now) / 1000);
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

export function OrdersTable({ orders }: { orders: Order[] }) {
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
                  to={`/orders?order_id=${order.id}`}
                >
                  {order.order_code}
                </Link>
              </td>
              <td>{order.delivery_address_label}</td>
              <td className="mono">
                {order.items.reduce((sum, item) => sum + item.quantity, 0)}
              </td>
              <td>
                <Status value={order.status} />
              </td>
              <td>
                <Status value={order.is_simulated ? 'simulation' : 'live'} />
              </td>
              <td>
                <EntityLink
                  path={`/stores/${order.assigned_store_id}`}
                  id={order.assigned_store_id}
                />
              </td>
              <td>
                <EntityLink
                  path={`/riders/${order.assigned_rider_id}`}
                  id={order.assigned_rider_id}
                />
              </td>
              <td>
                <EntityLink
                  path={`/live-map?order_id=${order.id}`}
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
                <Countdown order={order} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function Orders({ orderId }: { orderId: string | null }) {
  const [filters, setFilters] = useState<Query>({ page: 1 });
  const [zoneInput, setZoneInput] = useState('');
  const [placing, setPlacing] = useState(false);
  const [formMounted, setFormMounted] = useState(false);

  const load = useCallback(
    async (signal: AbortSignal): Promise<OrderPage | undefined> => {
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
          params: { query: { ...filters, page_size: PAGE_SIZE } },
        })
      ).data;
    },
    [filters, orderId],
  );

  const snapshot = useSnapshot('orders', load);
  const update = (query: Query) =>
    setFilters((current) => ({ ...current, ...query, page: 1 }));
  return (
    <>
      <div className="toolbar">
        {orderId ? (
          <Link className="button" to="/orders">
            All orders
          </Link>
        ) : (
          <div className="segments" aria-label="Order source">
            {(['All orders', 'Live', 'Simulation'] as const).map(
              (mode, index) => {
                const value = index === 0 ? undefined : index === 2;
                return (
                  <button
                    key={mode}
                    aria-pressed={filters.is_simulated === value}
                    onClick={() => update({ is_simulated: value })}
                  >
                    {mode}
                  </button>
                );
              },
            )}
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
      <section className="panel table-panel orders-table-panel">
        <div className="panel-header screen-data-heading">
          <div>
            <span className="screen-section-kicker">
              {orderId ? 'ORDER DETAIL' : 'FULFILLMENT QUEUE'}
            </span>
            <h2>{orderId ? 'Selected order' : 'Order activity'}</h2>
            <p>
              {snapshot?.data
                ? `${snapshot.data.total} ${snapshot.data.total === 1 ? 'order' : 'orders'} in the current result`
                : 'Review order status, SLA commitments, and delivery assignments.'}
            </p>
          </div>
          {snapshot?.data && (
            <span className="screen-count-chip">
              <strong>{snapshot.data.total}</strong>
              <span>{snapshot.data.total === 1 ? 'order' : 'orders'}</span>
            </span>
          )}
        </div>
        <OrdersTable orders={snapshot?.data?.items ?? []} />
        {!snapshot && (
          <p className="notice" role="status">
            Loading orders…
          </p>
        )}
        {snapshot?.data?.items.length === 0 && (
          <p className="notice">No matching orders.</p>
        )}
        {!orderId && snapshot?.data && (
          <Pager
            page={snapshot.data.page}
            size={snapshot.data.page_size}
            total={snapshot.data.total}
            change={(page) => setFilters((current) => ({ ...current, page }))}
          />
        )}
      </section>
      {formMounted && (
        <PlaceOrder open={placing} close={() => setPlacing(false)} />
      )}
    </>
  );
}
