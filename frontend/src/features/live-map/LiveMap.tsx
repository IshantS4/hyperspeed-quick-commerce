import { useCallback, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Grid3X3, MapPin } from 'lucide-react';
import { apiClient } from '../../api/client';
import { useSnapshot } from '../../api/operationsFeed';
import {
  DataState,
  Overlay,
  requestErrorDescription,
  Status,
  timestamp,
} from '../../app/ui';
import type { components } from '../../types/api';
import { MapCanvas, type MapSelection, type Viewport } from './MapCanvas';

type MapData = components['schemas']['MapOperationsResponse'];
type Order = components['schemas']['Order'];

export function filterMapByZone(
  data: MapData | undefined,
  zone: string,
): MapData | undefined {
  if (!data || !zone) return data;
  const orders = data.orders.filter(
    (order) => order.delivery_address_label === zone,
  );
  const orderIds = new Set(orders.map((order) => order.id));
  const routes = data.routes.filter((route) =>
    route.order_ids.some((id) => orderIds.has(id)),
  );
  const storeIds = new Set([
    ...orders.map((order) => order.assigned_store_id),
    ...routes.map((route) => route.store_id),
  ]);
  const riderIds = new Set([
    ...orders.map((order) => order.assigned_rider_id),
    ...routes.map((route) => route.rider_id),
  ]);
  return {
    ...data,
    orders,
    routes,
    stores: data.stores.filter((store) => storeIds.has(store.id)),
    riders: data.riders.filter((rider) => riderIds.has(rider.id)),
    geo_grid_cells: data.geo_grid_cells.filter(
      (cell) =>
        cell.order_ids.some((id) => orderIds.has(id)) ||
        cell.store_ids.some((id) => storeIds.has(id)) ||
        cell.rider_ids.some((id) => riderIds.has(id)),
    ),
  };
}

function MapInspection({
  selection,
  data,
  linkedOrder,
  close,
  open,
}: {
  selection: MapSelection;
  data?: MapData;
  linkedOrder?: Order;
  close: () => void;
  open: boolean;
}) {
  const order =
    selection.kind === 'order'
      ? (data?.orders.find((row) => row.id === selection.id) ??
        (linkedOrder?.id === selection.id ? linkedOrder : undefined))
      : undefined;
  const store =
    selection.kind === 'store'
      ? data?.stores.find((row) => row.id === selection.id)
      : undefined;
  const rider =
    selection.kind === 'rider'
      ? data?.riders.find((row) => row.id === selection.id)
      : undefined;
  const cell =
    selection.kind === 'cell'
      ? data?.geo_grid_cells.find((row) => row.cell_id === selection.id)
      : undefined;
  const routes =
    data?.routes.filter(
      (route) =>
        (selection.kind === 'route' && route.id === selection.id) ||
        route.id === order?.route_plan_id ||
        route.store_id === store?.id ||
        route.rider_id === rider?.id,
    ) ?? [];
  const riderId = rider?.id ?? order?.assigned_rider_id ?? routes[0]?.rider_id;
  const load = useCallback(
    async (signal: AbortSignal) =>
      riderId && open
        ? (
            await apiClient.GET('/api/v1/riders/{rider_id}', {
              signal,
              params: { path: { rider_id: riderId } },
            })
          ).data
        : undefined,
    [riderId, open],
  );
  const assignments = useSnapshot('riders', load);
  const active =
    assignments?.data?.assignments.filter(
      (assignment) =>
        routes.some((route) => route.id === assignment.route_plan_id) ||
        assignment.route_plan_id === order?.route_plan_id,
    ) ?? [];

  return (
    <Overlay title="Map inspection" open={open} close={close} drawer>
      <div className="dialog-content stack">
        <div>
          <strong>
            {order?.order_code ??
              store?.name ??
              rider?.name ??
              (cell ? 'Geo-Grid cell' : 'Route inspection')}
          </strong>
          <p className="mono wrap">{selection.id}</p>
          {order && (
            <>
              <p>
                {order.delivery_address_label} · <Status value={order.status} />
              </p>
              <Link to={`/orders?order_id=${order.id}`}>Order details</Link>
            </>
          )}
          {rider && (
            <>
              <Status value={rider.status} />{' '}
              <Link to={`/riders/${rider.id}`}>Rider assignments</Link>
            </>
          )}
          {store && (
            <>
              <Status value={store.status} />{' '}
              <Link to={`/stores/${store.id}`}>Store inventory</Link>
            </>
          )}
          {cell && (
            <p className="mono">
              {cell.cell_size_meters} m · {cell.store_ids.length} stores ·{' '}
              {cell.rider_ids.length} riders · {cell.order_ids.length} orders
            </p>
          )}
        </div>
        {!cell && (
          <>
            <section>
              <h3>Decision reasons</h3>
              {riderId && !assignments ? (
                <p className="muted">Loading decision reasons…</p>
              ) : assignments?.error ? (
                <DataState
                  kind="error"
                  compact
                  title="Assignment details unavailable"
                  description={requestErrorDescription(
                    assignments.error,
                    'assignment details',
                  )}
                />
              ) : active.every(
                  (assignment) => assignment.decision_reasons.length === 0,
                ) ? (
                <p className="muted">No active assignment reasons available.</p>
              ) : (
                active.map((assignment) => (
                  <ul className="reason-list" key={assignment.route_plan_id}>
                    {assignment.decision_reasons.map((reason, index) => (
                      <li key={`${reason.code}-${index}`}>
                        <span className="mono">{reason.code}</span>
                        <p>{reason.message}</p>
                      </li>
                    ))}
                  </ul>
                ))
              )}
            </section>
            <section>
              <h3>Route stops</h3>
              {routes.length === 0 && (
                <p className="muted">
                  No route stops in the current map snapshot.
                </p>
              )}
              {routes.map((route) => (
                <div key={route.id} className="route-detail">
                  <div>
                    <Status value={route.routing_mode} />{' '}
                    <span className="mono">
                      {(route.total_distance_meters / 1000).toFixed(2)} km
                    </span>
                  </div>
                  <ol className="stop-list">
                    {[...route.stops]
                      .sort((a, b) => a.sequence - b.sequence)
                      .map((stop) => (
                        <li key={stop.sequence}>
                          <span className="mono">{stop.sequence}</span>
                          <Status value={stop.stop_type} />
                          <Link
                            className="mono"
                            to={`/orders?order_id=${stop.order_id}`}
                          >
                            {stop.order_id.slice(0, 8)}
                          </Link>
                          <time
                            className="mono"
                            dateTime={stop.estimated_arrival_at}
                          >
                            {timestamp(stop.estimated_arrival_at)}
                          </time>
                        </li>
                      ))}
                  </ol>
                </div>
              ))}
            </section>
          </>
        )}
      </div>
    </Overlay>
  );
}

export function LiveMap({ orderId = null }: { orderId?: string | null }) {
  const [viewport, setViewport] = useState<Viewport>();
  const [grid, setGrid] = useState(false);
  const [zone, setZone] = useState('');
  const [selection, setSelection] = useState<MapSelection | undefined>(
    orderId ? { kind: 'order', id: orderId } : undefined,
  );
  const [inspectionOpen, setInspectionOpen] = useState(Boolean(orderId));
  const select = useCallback((next: MapSelection) => {
    setSelection(next);
    setInspectionOpen(true);
  }, []);
  const updateViewport = useCallback(
    (next: Viewport) =>
      setViewport((previous) =>
        previous &&
        Object.keys(next).every(
          (key) =>
            previous[key as keyof Viewport] === next[key as keyof Viewport],
        )
          ? previous
          : next,
      ),
    [],
  );
  const load = useCallback(
    async (signal: AbortSignal) =>
      viewport
        ? (
            await apiClient.GET('/api/v1/map/operations', {
              params: { query: viewport },
              signal,
            })
          ).data
        : undefined,
    [viewport],
  );
  const loadOrder = useCallback(
    async (signal: AbortSignal) =>
      orderId
        ? (
            await apiClient.GET('/api/v1/orders/{order_id}', {
              params: { path: { order_id: orderId } },
              signal,
            })
          ).data
        : undefined,
    [orderId],
  );
  const snapshot = useSnapshot('map', load);
  const linkedOrder = useSnapshot('orders', loadOrder);
  const zones = useMemo(
    () =>
      [
        ...new Set(
          snapshot?.data?.orders.map((order) => order.delivery_address_label),
        ),
      ].sort(),
    [snapshot?.data],
  );
  const data = useMemo(
    () => filterMapByZone(snapshot?.data, zone),
    [snapshot?.data, zone],
  );
  const cellSize = snapshot?.data?.geo_grid_cells[0]?.cell_size_meters;

  return (
    <section className="panel map-workspace" aria-label="Live map">
      <div className="panel-header map-toolbar">
        <div className="map-location">
          <MapPin size={17} />
          <strong>Bengaluru</strong>
        </div>
        <div className="map-actions">
          <label>
            Zone{' '}
            <select
              value={zone}
              onChange={(event) => setZone(event.target.value)}
            >
              <option value="">All zones</option>
              {zone && !zones.includes(zone) && <option>{zone}</option>}
              {zones.map((value) => (
                <option key={value}>{value}</option>
              ))}
            </select>
          </label>
          <button
            className="grid-toggle"
            aria-pressed={grid}
            onClick={() => setGrid((value) => !value)}
          >
            <Grid3X3 size={16} /> Geo-Grid{' '}
            {cellSize && <span className="mono">{cellSize} m</span>}
          </button>
        </div>
      </div>
      <MapCanvas
        data={data}
        grid={grid}
        focus={linkedOrder?.data?.customer_location}
        onSelect={select}
        onViewport={updateViewport}
      />
      <div className="map-footer">
        <div className="legend">
          <span>
            <i className="legend-store" /> Stores
          </span>
          <span>
            <i className="legend-rider" /> Riders
          </span>
          <span>
            <i className="legend-order" /> Active orders
          </span>
          <span>
            <i className="legend-route" /> Route stops
          </span>
        </div>
        <span className="mono muted">
          {snapshot?.data ? timestamp(snapshot.data.last_updated_at) : '—'}
        </span>
      </div>
      {(!snapshot || !viewport) && (
        <DataState
          kind="loading"
          title="Loading live operations"
          description="Fetching stores, riders and active routes."
        />
      )}
      {snapshot?.error && (
        <DataState
          kind="error"
          title="Live map data is unavailable"
          description={requestErrorDescription(snapshot.error, 'map data')}
        />
      )}
      {linkedOrder?.error && (
        <DataState
          kind="error"
          title="Order location is unavailable"
          description={requestErrorDescription(
            linkedOrder.error,
            'order location',
          )}
        />
      )}
      {data &&
        data.stores.length +
          data.riders.length +
          data.orders.length +
          data.routes.length ===
          0 &&           <DataState
            kind="empty"
            title="No operations in this view"
            description="Try another zone or check back when activity resumes."
          />}
      {selection && (
        <MapInspection
          selection={selection}
          data={data}
          linkedOrder={linkedOrder?.data}
          close={() => setInspectionOpen(false)}
          open={inspectionOpen}
        />
      )}
    </section>
  );
}
