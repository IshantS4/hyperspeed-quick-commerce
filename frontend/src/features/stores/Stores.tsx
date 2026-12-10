import { useCallback, useState } from 'react';
import { Link } from 'react-router-dom';
import { apiClient } from '../../api/client';
import { useSnapshot } from '../../api/operationsFeed';
import { Capacity, Pager, Status, timestamp } from '../../app/ui';

export function Stores({ storeId }: { storeId?: string }) {
  const [page, setPage] = useState(1);
  const load = useCallback(
    async (signal: AbortSignal) =>
      (
        await apiClient.GET('/api/v1/stores', {
          signal,
          params: { query: { page, page_size: 25 } },
        })
      ).data,
    [page],
  );
  const loadDetail = useCallback(
    async (signal: AbortSignal) =>
      storeId
        ? (
            await apiClient.GET('/api/v1/stores/{store_id}', {
              signal,
              params: { path: { store_id: storeId } },
            })
          ).data
        : undefined,
    [storeId],
  );
  const listing = useSnapshot('stores', load);
  const detail = useSnapshot('stores', loadDetail);
  const stores = listing?.data;

  return (
    <div className="stack">
      {storeId && (
        <section className="panel" aria-label="Store inventory">
          <div className="panel-header">
            <h2>{detail?.data?.name ?? 'Store inventory'}</h2>
            <Link to="/stores" className="button">
              All stores
            </Link>
          </div>
          {!detail && (
            <p className="notice" role="status">
              Loading inventory…
            </p>
          )}
          {detail?.error && (
            <p className="notice error" role="alert">
              {detail.error}
            </p>
          )}
          {detail?.data && (
            <>
              <div className="detail-summary">
                <Status value={detail.data.status} />
                <Capacity
                  name="Store load"
                  tone="gold"
                  used={detail.data.current_load}
                  max={detail.data.load_capacity}
                />
              </div>
              <div className="table-scroll">
                <table aria-label="SKU stock">
                  <thead>
                    <tr>
                      <th>SKU</th>
                      <th>Available</th>
                      <th>Reserved</th>
                      <th>Stock</th>
                      <th>Updated (IST)</th>
                    </tr>
                  </thead>
                  <tbody>
                    {detail.data.inventory.map((item) => (
                      <tr key={item.id}>
                        <td className="mono">{item.sku_id}</td>
                        <td className="mono">{item.available_quantity}</td>
                        <td className="mono">{item.reserved_quantity}</td>
                        <td>
                          <Status
                            value={
                              item.available_quantity === 0
                                ? 'stock_out'
                                : 'in_stock'
                            }
                          />
                        </td>
                        <td className="mono">{timestamp(item.updated_at)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {detail.data.inventory.length === 0 && (
                <p className="notice">No SKUs are recorded for this store.</p>
              )}
            </>
          )}
        </section>
      )}
      <section className="panel">
        <div className="table-scroll">
          <table aria-label="Dark stores">
            <thead>
              <tr>
                <th>Store</th>
                <th>Name</th>
                <th>Status</th>
                <th>Load / capacity</th>
                <th>Mode</th>
                <th>Inventory</th>
              </tr>
            </thead>
            <tbody>
              {stores?.items.map((store) => (
                <tr key={store.id}>
                  <td className="mono">{store.store_code}</td>
                  <td>{store.name}</td>
                  <td>
                    <Status value={store.status} />
                  </td>
                  <td>
                    <Capacity
                      name={`${store.name} load`}
                      tone="gold"
                      used={store.current_load}
                      max={store.load_capacity}
                    />
                  </td>
                  <td>
                    <Status
                      value={store.is_simulated ? 'simulation' : 'live'}
                    />
                  </td>
                  <td>
                    <Link className="entity-link" to={`/stores/${store.id}`}>
                      View stock
                    </Link>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {!listing && (
          <p className="notice" role="status">
            Loading stores…
          </p>
        )}
        {listing?.error && (
          <p className="notice error" role="alert">
            {listing.error}
          </p>
        )}
        {stores?.items.length === 0 && (
          <p className="notice">No stores found.</p>
        )}
        {stores && (
          <Pager
            page={stores.page}
            size={stores.page_size}
            total={stores.total}
            change={setPage}
          />
        )}
      </section>
    </div>
  );
}
