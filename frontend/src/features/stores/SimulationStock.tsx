import { useCallback, useState } from 'react';
import { Link } from 'react-router-dom';
import { apiClient } from '../../api/client';
import { useSnapshot } from '../../api/operationsFeed';
import { Status, timestamp } from '../../app/ui';
import type { components } from '../../types/api';
import './store-stock.css';

type RunStatus = components['schemas']['SimulationRun']['status'];

export function SimulationStock({
  runId,
  storeId,
  status,
  stock,
  opening,
  names,
  updatedAt,
  stale,
}: {
  runId: string;
  storeId: string;
  status?: RunStatus;
  stock: Record<string, number>;
  opening?: Record<string, number>;
  names?: Record<string, string>;
  updatedAt?: string;
  stale: boolean;
}) {
  const [changedOnly, setChangedOnly] = useState(false);
  const loadOrders = useCallback(
    async (signal: AbortSignal) =>
      (
        await apiClient.GET('/api/v1/simulations/{run_id}/orders', {
          params: { path: { run_id: runId }, query: { page_size: 100 } },
          signal,
        })
      ).data?.items
        .filter((order) => order.assigned_store_id === storeId)
        .slice(0, 4),
    [runId, storeId],
  );
  const orders = useSnapshot('simulation', loadOrders, 1_000);
  const rows = Object.entries(stock).map(([sku, available]) => {
    const initial = opening?.[sku];
    return {
      sku,
      available,
      initial,
      name: names?.[sku] ?? sku,
      change: initial === undefined ? 0 : available - initial,
    };
  });
  const changed = rows.filter((row) => row.change !== 0);
  const displayedRows = changedOnly
    ? changed
    : [...changed, ...rows.filter((row) => row.change === 0)];
  const soldOut = changed.filter((row) => row.available === 0);
  const unitsAvailable = rows.reduce((total, row) => total + row.available, 0);

  return (
    <div className="simulation-stock">
      <div className="simulation-stock-summary">
        <div>
          <strong>{unitsAvailable}</strong>
          <span>Units available</span>
        </div>
        <div>
          <strong>{changed.length}</strong>
          <span>SKUs changed</span>
        </div>
        <div>
          <strong>{rows.filter((row) => row.available === 0).length}</strong>
          <span>Out of stock</span>
        </div>
      </div>
      <div className="simulation-stock-toolbar">
        <div>
          <strong>
            {stale
              ? 'Reconnecting'
              : status === 'running'
                ? 'Updating live'
                : status === 'queued'
                  ? 'Waiting for run'
                  : 'Run inventory'}
          </strong>
          {updatedAt && (
            <time dateTime={updatedAt}>Checked {timestamp(updatedAt)} IST</time>
          )}
        </div>
        {opening && (
          <button
            type="button"
            aria-pressed={changedOnly}
            onClick={() => setChangedOnly(!changedOnly)}
          >
            Changed stock
          </button>
        )}
      </div>
      {!!soldOut.length && (
        <p className="notice" role="status">
          <strong>Sold out during this run</strong>{' '}
          {soldOut.map((row) => row.name).join(', ')}
        </p>
      )}
      {!!orders?.data?.length && (
        <section aria-label="Recent orders using this stock">
          <h3>Recent orders using this stock</h3>
          <ul className="simulation-stock-orders">
            {orders.data.map((order) => (
              <li key={order.id}>
                <Link
                  className="entity-link mono"
                  to={`/orders?order_id=${order.id}&run_id=${runId}`}
                >
                  {order.order_code}
                </Link>
                <span>
                  {order.items
                    .map(
                      (item) =>
                        `${item.quantity} × ${names?.[item.sku_id] ?? item.sku_id}`,
                    )
                    .join(', ')}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
      <div className="table-scroll">
        <table aria-label="Simulation store stock">
          <thead>
            <tr>
              <th>Product</th>
              {opening && <th>Opening</th>}
              <th>Available now</th>
              {opening && <th>Change</th>}
              <th>Stock</th>
            </tr>
          </thead>
          <tbody>
            {displayedRows.map(({ sku, name, available, initial, change }) => (
              <tr key={sku} data-stock-changed={change !== 0}>
                <td title={sku}>{name}</td>
                {opening && <td className="mono">{initial ?? '—'}</td>}
                <td className="mono">
                  <strong key={available} className="simulation-stock-quantity">
                    {available}
                  </strong>
                </td>
                {opening && (
                  <td className="mono">
                    {change < 0
                      ? `−${Math.abs(change)}`
                      : change > 0
                        ? `+${change}`
                        : '—'}
                  </td>
                )}
                <td>
                  <Status value={available === 0 ? 'stock_out' : 'in_stock'} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {changedOnly && !changed.length && (
          <p className="notice">
            Stock changes will appear as orders are accepted.
          </p>
        )}
      </div>
    </div>
  );
}
