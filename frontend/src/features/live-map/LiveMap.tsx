import {formatOrderLabel,formatRiderLabel,formatStoreName,formatZoneLabel} from '../../utils/displayLabels';
import { useCallback, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Activity, AlertTriangle, Grid3X3, MapPin } from 'lucide-react';
import { ApiRequestError, apiClient } from '../../api/client';
import { useSnapshot } from '../../api/operationsFeed';
import {
  DataState,
  Overlay,
  requestErrorDescription,
  Status,
  timestamp,
} from '../../app/ui';
import type { components } from '../../types/api';
import {
  hasTomTomMapKey,
  MapCanvas,
  type MapCanvasStatus,
  type MapSelection,
  type Viewport,
} from './MapCanvas';

import { markerIcons } from './markerIcons';

type MapData = components['schemas']['MapOperationsResponse'] &
  Pick<components['schemas']['SimulationOperationsResponse'], 'rider_road_legs' | 'service_areas'>;
type Order = components['schemas']['Order'];

export function filterMapByZone(
  data: MapData | undefined,
  zone: string,
): MapData | undefined {
  if (!data || !zone) return data;
  const area = data.service_areas?.find((serviceArea) => serviceArea.store_id === zone);
  const areaOrders = new Set(area?.order_ids);
  const orders = data.orders.filter((order) =>
    area ? areaOrders.has(order.id) : order.delivery_address_label === zone,
  );
  const orderIds = new Set(orders.map((order) => order.id));
  const routes = data.routes.filter((route) =>
    route.order_ids.some((id) => orderIds.has(id)),
  );
  const storeIds = new Set([
    area?.store_id,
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
    service_areas: area ? [area] : data.service_areas,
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
  runId,
  close,
  open,
}: {
  selection: MapSelection;
  data?: MapData;
  linkedOrder?: Order;
  runId?: string | null;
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
  const serviceArea = data?.service_areas?.find((area) => area.store_id === store?.id);
  const orderArea = data?.service_areas?.find((area) =>
    order ? area.order_ids?.includes(order.id) : false,
  );
  const orderStore = data?.stores.find((row) => row.id === orderArea?.store_id);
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
          <strong title={selection.id}>
            {order ? formatOrderLabel(order.id) : store ? formatStoreName(store.store_code,store.name) : rider ? formatRiderLabel(rider.id,rider.name) : 'Route inspection'}
          </strong>
          {order && (
            <>
              <p>
                {formatZoneLabel(order.delivery_address_label)} · <Status value={order.status} />
              </p>
              {orderStore && <p>Service area store &middot; {formatStoreName(orderStore.store_code,orderStore.name)}</p>}
              <Link to={`/orders?order_id=${order.id}${runId ? `&run_id=${runId}` : ''}`}>
                Order details
              </Link>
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
              {serviceArea && <p>{serviceArea.order_ids?.length ?? 0} active orders in this area</p>}
            </>
          )}
        </div>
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
                  <p title={reason.code}>{reason.message}</p>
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
                      to={`/orders?order_id=${stop.order_id}${runId ? `&run_id=${runId}` : ''}`}
                    >
                      {formatOrderLabel(stop.order_id)}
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
      </div>
    </Overlay>
  );
}

export function LiveMap({
  orderId = null,
  runId: requestedRunId,
}: {
  orderId?: string | null;
  runId?: string | null;
}) {
  const discoverRun = requestedRunId === undefined && !orderId;
  const loadCurrentRun = useCallback(async (signal: AbortSignal) => {
    if (!discoverRun) return undefined;
    const { data } = await apiClient.GET('/api/v1/simulations', {
      params: { query: { status: 'running', page_size: 1 } },
      signal,
    });
    return data?.items[0]?.id ?? null;
  }, [discoverRun]);
  const currentRun = useSnapshot('simulation', loadCurrentRun, discoverRun ? 4000 : undefined);
  const runId = requestedRunId ?? currentRun?.data ?? null;
  const [viewport, setViewport] = useState<Viewport>();
  const [grid, setGrid] = useState(true);
  const [zone, setZone] = useState('');
  const [trafficFlow, setTrafficFlow] = useState(true);
  const [trafficIncidents, setTrafficIncidents] = useState(false);
  const [mapStatus, setMapStatus] = useState<MapCanvasStatus>(
    hasTomTomMapKey ? 'loading' : 'missing-key',
  );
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
  const updateMapStatus = useCallback(
    (status: MapCanvasStatus) => setMapStatus(status),
    [],
  );
  const load = useCallback(
    async (signal: AbortSignal): Promise<{ data: MapData; roadPlayback: boolean } | undefined> => {
      if (runId) {
        try {
          const { data } = await apiClient.GET(
            '/api/v1/simulations/{run_id}/operations',
            {
              params: { path: { run_id: runId } },
              signal,
            },
          );
          if (data) return { data, roadPlayback: true };
        } catch (error) {
          if (!(error instanceof ApiRequestError) || error.status !== 404) throw error;
          // An ephemeral run snapshot can be missing while the live map remains available.
        }
      }
      if (!viewport) return undefined;
      const { data } = await apiClient.GET('/api/v1/map/operations', {
        params: { query: viewport },
        signal,
      });
      return data ? { data, roadPlayback: false } : undefined;
    },
    [runId, viewport],
  );
  const loadOrder = useCallback(async (signal: AbortSignal) => {
    if (!orderId) return undefined;
    if (runId) {
      const { data } = await apiClient.GET('/api/v1/simulations/{run_id}/orders', {
        params: { path: { run_id: runId }, query: { order_id: orderId, page_size: 1 } },
        signal,
      });
      return data?.items[0];
    }
    const { data } = await apiClient.GET('/api/v1/orders/{order_id}', {
      params: { path: { order_id: orderId } },
      signal,
    });
    return data;
  }, [orderId, runId]);
  const snapshot = useSnapshot('map', load, runId ? 250 : undefined);
  const linkedOrder = useSnapshot(
    runId ? 'simulation' : 'orders', loadOrder, orderId && runId ? 1_000 : undefined,
  );
  const lastSnapshot = useRef<{ runId: string | null; snapshot: NonNullable<typeof snapshot>['data'] }>(undefined);
  if (snapshot?.data) lastSnapshot.current = { runId, snapshot: snapshot.data };
  const visibleSnapshot = snapshot?.data ??
    (lastSnapshot.current?.runId === runId ? lastSnapshot.current.snapshot : undefined);
  const mapSnapshot = visibleSnapshot?.data;
  const roadPlayback = visibleSnapshot?.roadPlayback ?? false;
  const areas = mapSnapshot?.service_areas;
  const zones = useMemo(() => {
    if (mapSnapshot?.service_areas?.length) {
      return mapSnapshot.service_areas.flatMap((area) => {
        const store = mapSnapshot.stores.find((row) => row.id === area.store_id);
        return store ? [{ id: store.id, label: formatStoreName(store.store_code,store.name) }] : [];
      });
    }
    return [...new Set(mapSnapshot?.orders.map((order) => order.delivery_address_label))]
      .sort()
      .map((label) => ({ id: label, label:formatZoneLabel(label) }));
  }, [mapSnapshot]);
  const visibleZone = zones.some(({ id }) => id === zone) ? zone : '';
  const data = useMemo(
    () => filterMapByZone(mapSnapshot, visibleZone),
    [mapSnapshot, visibleZone],
  );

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
              value={visibleZone}
              onChange={(event) => setZone(event.target.value)}
            >
              <option value="">All zones</option>
              {zones.map(({ id, label }) => (
                <option key={id} value={id}>{label}</option>
              ))}
            </select>
          </label>
          <button
            className="grid-toggle"
            aria-pressed={Boolean(areas?.length && grid)}
            disabled={!areas?.length}
            onClick={() => setGrid((value) => !value)}
          >
            <Grid3X3 size={16} /> Geo-Grid
          </button>
          <button
            className="traffic-toggle"
            aria-label="Toggle TomTom traffic flow"
            aria-pressed={trafficFlow}
            disabled={!hasTomTomMapKey || mapStatus !== 'ready'}
            onClick={() => setTrafficFlow((value) => !value)}
            title="Live road speed and congestion"
          >
            <Activity size={15} />
            <span>Traffic flow</span>
          </button>
          <button
            className="traffic-toggle"
            aria-label="Toggle TomTom traffic incidents"
            aria-pressed={trafficIncidents}
            disabled={!hasTomTomMapKey || mapStatus !== 'ready'}
            onClick={() => setTrafficIncidents((value) => !value)}
            title="Live road incidents and closures"
          >
            <AlertTriangle size={15} />
            <span>Incidents</span>
          </button>
        </div>
      </div>
      <MapCanvas
        data={data}
        grid={grid}
        roadPlayback={roadPlayback}
        focus={linkedOrder?.data?.customer_location}
        trafficFlow={trafficFlow}
        trafficIncidents={trafficIncidents}
        onSelect={select}
        onViewport={updateViewport}
        onStatus={updateMapStatus}
      />
      <div className="map-footer">
        <div className="legend">
          <span>
            <img src={markerIcons.store} alt="" /> Dark stores
          </span>
          <span>
            <img src={markerIcons.rider} alt="" /> Riders
          </span>
          <span>
            <img src={markerIcons.order} alt="" /> Active orders
          </span>
          <span>
            <i className="legend-route" /> {roadPlayback ? 'Current road leg' : 'Route'}
          </span>
          <span>
            <i className="legend-flow" /> Traffic flow
          </span>
          <span>
            <i className="legend-incident" /> Incidents
          </span>
        </div>
        <span
          className="map-note"
          title="Road geometry is included when the selected routing provider supplies it."
        >
          {roadPlayback
            ? mapSnapshot?.orders.length ? 'Moving riders follow verified road routes.' : 'No active orders right now.'
            : 'Road routes use backend geometry; synthetic routes remain clearly approximate.'}
        </span>
        {!!areas?.length && (
          <a className="map-note" href="https://www.openstreetmap.org/copyright">
            Boundaries &copy; OpenStreetMap contributors
          </a>
        )}
        <span className="mono muted">
          {mapSnapshot ? timestamp(mapSnapshot.last_updated_at) : '—'}
        </span>
      </div>
      {mapStatus === 'loading' && (!snapshot || !viewport) && (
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
          0 && (
          <DataState
            kind="empty"
            title="No operations in this view"
            description="Try another zone or check back when activity resumes."
          />
        )}
      {selection && (
        <MapInspection
          selection={selection}
          data={data}
          linkedOrder={linkedOrder?.data}
          runId={roadPlayback || orderId ? runId : null}
          close={() => setInspectionOpen(false)}
          open={inspectionOpen}
        />
      )}
    </section>
  );
}
