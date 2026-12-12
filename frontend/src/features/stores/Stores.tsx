import { useCallback, useState } from 'react';
import { Link } from 'react-router-dom';
import { apiClient } from '../../api/client';
import { useSnapshot } from '../../api/operationsFeed';
import {
  Capacity,
  DataState,
  Overlay,
  Pager,
  Status,
  requestErrorDescription,
  timestamp,
} from '../../app/ui';

import { DispatchAlerts } from '../simulation/DispatchAlerts';
import { useSimulationOperations } from '../simulation/useSimulationOperations';

export function Stores({ storeId, runId: linkedRunId }: { storeId?: string; runId?: string | null }) {
  const [page, setPage] = useState(1);
  const [inventoryStoreId, setInventoryStoreId] = useState<string>();
  const { runId, operations: simulation } = useSimulationOperations(linkedRunId, !storeId);
  const simulationStores = simulation?.data?.stores;
  const storeInventory = simulation?.data?.store_inventory;
  const stock = inventoryStoreId ? storeInventory?.[inventoryStoreId] : undefined;
  const stockRows = Object.entries(stock ?? {});
  const outOfStock = stockRows.filter(([, quantity]) => quantity === 0).length;
  const stockUpdatedAt = simulation?.data?.last_updated_at;
  const inventoryStore = simulationStores?.find((store) => store.id === inventoryStoreId);
  const showSimulationInventory = Boolean(storeInventory && Object.keys(storeInventory).length);
  const isSimulation = Boolean(linkedRunId || simulationStores);
  const overloadAlerts = simulation?.data?.dispatch_alerts?.filter(
    (alert) => alert.kind === 'rider_overload' && (!storeId || storeId === alert.store_id),
  );
  const load = useCallback(
    async (signal: AbortSignal) =>
      isSimulation ? undefined : (
        await apiClient.GET('/api/v1/stores', {
          signal,
          params: { query: { page, page_size: 25 } },
        })
      ).data,
    [isSimulation, page],
  );
  const loadDetail = useCallback(
    async (signal: AbortSignal) =>
      storeId && !isSimulation
        ? (
            await apiClient.GET('/api/v1/stores/{store_id}', {
              signal,
              params: { path: { store_id: storeId } },
            })
          ).data
        : undefined,
    [isSimulation, storeId],
  );
  const listing = useSnapshot('stores', load);
  const detail = useSnapshot('stores', loadDetail);
  const visibleSimulationStores = simulationStores?.filter((store) => !storeId || store.id === storeId);
  const stores = isSimulation
    ? visibleSimulationStores && { items: visibleSimulationStores, total: visibleSimulationStores.length }
    : listing?.data;

  return (
    <div className="stack">
      <DispatchAlerts key={runId} title="Rider overload alerts" alerts={overloadAlerts} />
      {isSimulation && simulation?.error && (
        <DataState
          kind="error"
          title="Simulation stores are unavailable"
          description={requestErrorDescription(simulation.error, 'simulation stores')}
        />
      )}
      {storeId && !isSimulation && (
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
            <DataState
              kind="error"
              compact
              title="Store inventory is unavailable"
              description={requestErrorDescription(
                detail.error,
                'store inventory',
              )}
            />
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
      <section className="panel stores-table-panel">
        <div className="panel-header screen-data-heading">
          <div>
            <span className="screen-section-kicker">STORE NETWORK</span>
            <h2>{isSimulation ? 'Simulation dark stores' : 'Dark stores'}</h2>
            <p>
              {stores
                ? `${stores.total} ${stores.total === 1 ? 'location' : 'locations'} registered`
                : 'Store readiness, capacity, and inventory status.'}
            </p>
          </div>
          {stores && (
            <span className="screen-count-chip">
              <strong>{stores.total}</strong>
              <span>{stores.total === 1 ? 'location' : 'locations'}</span>
            </span>
          )}
        </div>
        <div className="table-scroll">
          <table aria-label="Dark stores">
            <thead>
              <tr>
                <th>Store</th>
                <th>Name</th>
                <th>Status</th>
                <th>Load / capacity</th>
                <th>Mode</th>
                {(!isSimulation || showSimulationInventory) && <th>Inventory</th>}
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
                  {showSimulationInventory && (
                    <td>
                      <button type="button" className="entity-link" onClick={() => setInventoryStoreId(store.id)}>
                        View stock ({Object.keys(storeInventory?.[store.id] ?? {}).length} SKUs)
                      </button>
                    </td>
                  )}
                  {!isSimulation && (
                    <td>
                      <Link className="entity-link" to={`/stores/${store.id}`}>
                        View stock
                      </Link>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {(isSimulation ? !simulation : !listing) && (
          <p className="notice" role="status">
            Loading stores…
          </p>
        )}
        {!isSimulation && listing?.error && (
          <DataState
            kind="error"
            compact
            title="Store data is unavailable"
            description={requestErrorDescription(listing.error, 'stores')}
          />
        )}
        {stores?.items.length === 0 && (
          <p className="notice">No stores found.</p>
        )}
        {!isSimulation && listing?.data && (
          <Pager
            page={listing.data.page}
            size={listing.data.page_size}
            total={listing.data.total}
            change={setPage}
          />
        )}
      </section>
      <Overlay
        open={Boolean(stock && inventoryStore)}
        close={() => setInventoryStoreId(undefined)}
        title={inventoryStore ? `${inventoryStore.name} inventory` : 'Store inventory'}
      >
        {stock && (
          <>
            <div className="detail-summary">
              <span><strong>{stockRows.length}</strong> SKUs</span>
              <span><strong>{outOfStock}</strong> out of stock</span>
              {stockUpdatedAt && <time dateTime={stockUpdatedAt}>Updated {timestamp(stockUpdatedAt)} IST</time>}
            </div>
            <div className="table-scroll">
              <table aria-label="Simulation store stock">
              <thead><tr><th>Product</th><th>Available</th><th>Stock</th></tr></thead>
              <tbody>
                {stockRows.map(([sku, quantity]) => (
                  <tr key={sku}>
                    <td title={sku}>{simulation?.data?.sku_names?.[sku] ?? sku}</td>
                    <td className="mono">{quantity}</td>
                    <td><Status value={quantity === 0 ? 'stock_out' : 'in_stock'} /></td>
                  </tr>
                ))}
              </tbody>
              </table>
            </div>
          </>
        )}
      </Overlay>
    </div>
  );
}
