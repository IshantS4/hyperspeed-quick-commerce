import { useCallback, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { apiClient } from '../../api/client';
import { useSnapshot, invalidate } from '../../api/operationsFeed';
import {
  createJudgeOrder,
  dispatch,
  outcome,
  type Order,
  type Store,
  type OrderInput,
  type InstantOutcome,
} from '../../api/pairedArenaApi';
import {
  formatSkuName,
  formatStoreName,
  formatOrderLabel,
  formatRiderLabel,
  formatZoneLabel,
  formatEtaDisplay,
  formatDecision,
} from '../../utils/displayLabels';
import { PairedOrderCompareCard } from './PairedOrderCompareCard';
import './order-demo.css';

const zones = [
  { name: 'Indiranagar', latitude: 12.9784, longitude: 77.6408 },
  { name: 'Koramangala', latitude: 12.9352, longitude: 77.6245 },
  { name: 'Jayanagar', latitude: 12.925, longitude: 77.5938 },
  { name: 'HSR Layout', latitude: 12.9116, longitude: 77.6389 },
] as const;
const milk = 'SKU-MILK-1L';
export function stockOptions(
  rows: {
    sku_id: string;
    available_quantity: number;
    reserved_quantity: number;
  }[],
) {
  const stock = new Map<string, number>();
  for (const row of rows)
    stock.set(
      row.sku_id,
      (stock.get(row.sku_id) ?? 0) +
        Math.max(0, row.available_quantity - row.reserved_quantity),
    );
  return [...stock].sort(
    ([a], [b]) =>
      Number(b === milk) - Number(a === milk) ||
      formatSkuName(a).localeCompare(formatSkuName(b)),
  );
}

async function catalog(signal: AbortSignal) {
  const stores: Store[] = [];
  for (let page = 1; ; page++) {
    const { data } = await apiClient.GET('/api/v1/stores', {
      params: { query: { page, page_size: 100 } },
      signal,
    });
    if (!data) throw new Error('Stores unavailable');
    stores.push(...data.items);
    if (!data.items.length || stores.length >= data.total) break;
  }
  const stock = await Promise.all(
    stores
      .filter((s) => s.is_simulated && s.status !== 'closed')
      .map(async (store) => {
        const { data } = await apiClient.GET('/api/v1/stores/{store_id}', {
          params: { path: { store_id: store.id } },
          signal,
        });
        if (!data) throw new Error('Stock unavailable');
        return data.inventory;
      }),
  );
  return { stores, options: stockOptions(stock.flat()) };
}
async function recent(signal: AbortSignal) {
  return (
    await apiClient.GET('/api/v1/orders', {
      params: { query: { page: 1, page_size: 25 } },
      signal,
    })
  ).data?.items;
}
const steps = [
  'Placed',
  'Accepted',
  'Picking',
  'Assigned',
  'Picked Up',
  'Out for Delivery',
  'Delivered',
];
function Tracker({ id, initial }: { id?: string; initial?: Order }) {
  const order = useSnapshot(
    'orders',
    useCallback(
      async (signal: AbortSignal) => {
        if (id)
          return (
            await apiClient.GET('/api/v1/orders/{order_id}', {
              params: { path: { order_id: id } },
              signal,
            })
          ).data;
      },
      [id],
    ),
    id ? 5000 : undefined,
  );
  const eta = useSnapshot(
    'orders',
    useCallback(
      async (signal: AbortSignal) => {
        if (id)
          return (
            await apiClient.GET('/api/v1/orders/{order_id}/eta', {
              params: { path: { order_id: id } },
              signal,
            })
          ).data;
      },
      [id],
    ),
    id ? 5000 : undefined,
  );
  const item = order?.data ?? initial;
  const status = item?.status;
  const step =
    status === 'ready_for_dispatch'
      ? 2
      : steps.findIndex((s) => s.toLowerCase().replaceAll(' ', '_') === status);
  const estimate = eta?.data
    ? eta.data.eta?.predicted_eta_at
    : item?.predicted_eta_at;
  return (
    <div className="lab-tracker">
      <small>
        Live Customer Delivery Tracker {id && '· ' + formatOrderLabel(id)}
      </small>
      <h2 aria-live="polite">
        {!id
          ? 'Track your delivery'
          : !item
            ? order
              ? 'Order unavailable'
              : 'Loading order…'
            : formatEtaDisplay(estimate, status, Date.now(), item)}
      </h2>
      <p>
        {item
          ? formatZoneLabel(item.delivery_address_label) +
            ' · ' +
            (status ?? '').replaceAll('_', ' ')
          : 'Place a test order or select a recent order below.'}
      </p>
      {id && (eta?.error || order?.error) && (
        <p role="status">Live updates unavailable. Last known details shown.</p>
      )}
      <ol>
        {steps.map((s, i) => (
          <li
            key={s}
            data-done={i <= step}
            aria-current={i === step ? 'step' : undefined}
          >
            {s}
          </li>
        ))}
      </ol>
      <div className="lab-row">
        <button disabled={!id} onClick={() => invalidate('orders')}>
          Refresh ETA
        </button>
        {id && (
          <Link to={'/ops?order_id=' + encodeURIComponent(id)}>
            View on map →
          </Link>
        )}
      </div>
    </div>
  );
}

export function OrderEtaLab() {
  const [query, setQuery] = useSearchParams();
  const id = query.get('order_id') || undefined;
  const inventory = useSnapshot('stores', catalog, 30000);
  const orders = useSnapshot('orders', recent);
  const [zone, setZone] = useState<(typeof zones)[number]>(zones[0]);
  const [sku, setSku] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [created, setCreated] = useState<Order[]>([]);
  const [results, setResults] = useState<InstantOutcome[]>([]);
  const products = inventory?.data?.options ?? [];
  const choice = sku || products.find(([, count]) => count > 0)?.[0];
  const count = products.find(([code]) => code === choice)?.[1] ?? 0;
  const stores = inventory?.data?.stores ?? [];
  const disabled = !!inventory?.error || busy || !choice;
  const track = (orderId: string) =>
    setQuery({ order_id: orderId }, { replace: true });
  async function submit(paired: boolean) {
    if (disabled || !choice || count < (paired ? 2 : 1)) return;
    const payload: OrderInput = {
      customer_location: { latitude: zone.latitude, longitude: zone.longitude },
      delivery_address_label: zone.name,
      items: [{ sku_id: choice, quantity: 1 }],
      priority: 'normal',
      is_simulated: true,
    };
    setBusy(true);
    setResults([]);
    setCreated([]);
    setMessage('Placing test orders…');
    const placed: Order[] = [];
    try {
      for (let i = 0; i < (paired ? 2 : 1); i++) {
        const order = await createJudgeOrder(payload);
        placed.push(order);
        setCreated([...placed]);
        track(order.id);
      }
      const outcomes: InstantOutcome[] = [];
      for (const [index, order] of placed.entries()) {
        const mode = paired && index === 0 ? 'baseline' : 'optimized';
        setMessage(
          'Dispatching ' +
            (mode === 'baseline' ? 'Normal App' : 'HyperSpeed') +
            '…',
        );
        const plan = await dispatch(mode, [order]);
        outcomes.push(await outcome(order, plan, stores));
        setResults([...outcomes]);
      }
      setMessage(
        paired
          ? ''
          : outcomes[0]?.status === 'assigned'
            ? 'Rider assigned.'
            : 'Awaiting Dispatch',
      );
    } catch {
      setMessage(
        'Could not confirm every step. ' +
          placed.length +
          ' orders confirmed. Check recent orders before retrying.',
      );
    } finally {
      setBusy(false);
      invalidate('orders', 'map', 'stores', 'riders', 'summary');
    }
  }
  const current =
    orders?.data?.find((o) => o.id === id) ?? created.find((o) => o.id === id);
  return (
    <section className="order-lab">
      <header>
        <small>Bengaluru · Simulated test orders</small>
        <h1>Customer Checkout</h1>
      </header>
      <div className="lab-layout">
        <div className="lab-checkout">
          <h2>Delivery zone</h2>
          <div className="lab-row">
            {zones.map((z) => (
              <button
                key={z.name}
                aria-pressed={zone === z}
                disabled={busy}
                onClick={() => setZone(z)}
              >
                {z.name}
              </button>
            ))}
          </div>
          <h2>Choose a grocery item</h2>
          <small>Available across simulated stores · One item per order</small>
          <div className="lab-products">
            {products.map(([code, n]) => (
              <button
                key={code}
                disabled={!n || busy}
                aria-pressed={choice === code}
                onClick={() => setSku(code)}
              >
                <strong>{formatSkuName(code)}</strong>
                <small data-empty={!n}>
                  {n ? n + ' in stock' : 'Out of Stock'}
                </small>
              </button>
            ))}
          </div>
          {inventory?.error ? (
            <p role="alert">
              Stock unavailable.{' '}
              <button onClick={() => invalidate('stores')}>Retry</button>
            </p>
          ) : (
            !products.length && (
              <p>{inventory ? 'No groceries available.' : 'Checking stock…'}</p>
            )
          )}
          <button
            className="lab-primary"
            disabled={disabled || count < 1}
            onClick={() => void submit(false)}
          >
            Place Live Order (HyperSpeed)
          </button>
          <button
            className="lab-pair"
            disabled={disabled || count < 2}
            onClick={() => void submit(true)}
          >
            Place &amp; Compare Paired Order (Baseline vs. HyperSpeed)
          </button>
          <small>
            Paired orders use two units and share stock and riders. Normal App
            dispatches first.
          </small>
          <div role="status">{message}</div>
          {created.length > 0 && (
            <div className="lab-row">
              {created.map((o) => (
                <button
                  key={o.id}
                  aria-pressed={o.id === id}
                  onClick={() => track(o.id)}
                >
                  Track {formatOrderLabel(o.id)}
                </button>
              ))}
            </div>
          )}
        </div>
        <div>
          <Tracker id={id} initial={current} />
          {results[0] && results[1] ? (
            <PairedOrderCompareCard
              baseline={results[0]}
              optimized={results[1]}
            />
          ) : (
            results[0] && (
              <p>
                {[
                  ...results[0].decision_reasons,
                  ...results[0].rejection_reasons,
                ]
                  .map(formatDecision)
                  .join(' · ')}
              </p>
            )
          )}
        </div>
      </div>
      <details className="lab-recent">
        <summary>Recent Orders — Cleaned View</summary>
        <h2>All orders</h2>
        <div>
          <table>
            <thead>
              <tr>
                {['Order #', 'Zone', 'Items', 'Store', 'Rider', 'ETA'].map(
                  (h) => (
                    <th key={h}>{h}</th>
                  ),
                )}
              </tr>
            </thead>
            <tbody>
              {orders?.data?.map((o) => {
                const store = stores.find((s) => s.id === o.assigned_store_id);
                return (
                  <tr key={o.id}>
                    <td>
                      <button disabled={busy} onClick={() => track(o.id)}>
                        {formatOrderLabel(o.id)}
                      </button>
                    </td>
                    <td>{formatZoneLabel(o.delivery_address_label)}</td>
                    <td>
                      {o.items
                        .map((item) => formatSkuName(item.sku_id))
                        .join(', ')}
                    </td>
                    <td>
                      {formatStoreName(
                        store?.store_code ?? o.assigned_store_id,
                        store?.name,
                      )}
                    </td>
                    <td>{formatRiderLabel(o.assigned_rider_id)}</td>
                    <td>
                      {formatEtaDisplay(
                        o.predicted_eta_at,
                        o.status,
                        Date.now(),
                        o,
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        {orders?.error ? (
          <p>Recent orders unavailable.</p>
        ) : (
          !orders?.data?.length && (
            <p>{orders ? 'No orders yet.' : 'Loading orders…'}</p>
          )
        )}
      </details>
    </section>
  );
}
