import { useCallback } from 'react';
import { apiClient } from '../../api/client';
import { useSnapshot } from '../../api/operationsFeed';
import { fetchRun, nearest, type Order } from '../../api/pairedArenaApi';
import type { components } from '../../types/api';
import {
  formatOrderLabel,
  formatStoreName,
  formatRiderLabel,
  formatDecision,
  formatStopTime,
} from '../../utils/displayLabels';
import { Sample } from '../arena/ProofDrawer';
import type { MapSelection } from '../live-map/MapCanvas';

type Schema = components['schemas'];
type Props = {
  data?: Schema['MapOperationsResponse'];
  selection: MapSelection;
  order?: Order;
  plan?: Schema['DispatchPlan'];
  runId?: string;
  close: () => void;
};

function SavedRoute({ runId }: { runId?: string }) {
  const saved = useSnapshot(
    'simulation',
    useCallback(
      async (signal: AbortSignal) => {
        if (runId) return fetchRun(runId, signal);
        // A single saved run is sufficient, even without a comparison pair.
        for (let page = 1; ; page++) {
          const { data } = await apiClient.GET('/api/v1/simulations', {
            params: { query: { status: 'completed', page, page_size: 20 } },
            signal,
          });
          const sample = data?.items.find((run) => run.dispatch_sample);
          if (sample) return sample;
          if (!data?.items.length || page * data.page_size >= data.total)
            return;
        }
      },
      [runId],
    ),
  );
  return (
    <details open={!!runId}>
      <summary>Saved simulation route</summary>
      {!saved ? (
        <p>Looking for a saved run…</p>
      ) : saved.error ? (
        <p>Saved run unavailable.</p>
      ) : (
        <Sample run={saved.data} />
      )}
    </details>
  );
}

export function ExplainabilityDrawer({
  data,
  selection,
  order,
  plan,
  runId,
  close,
}: Props) {
  const { kind, id } = selection;
  const route = data?.routes.find((r) =>
    kind === 'route'
      ? r.id === id
      : kind === 'order'
        ? r.order_ids.includes(id)
        : kind === 'rider'
          ? r.rider_id === id
          : r.store_id === id,
  );
  const target =
    order ?? data?.orders.find((o) => route?.order_ids.includes(o.id));
  const orderId = kind === 'order' ? id : (target?.id ?? route?.order_ids[0]);
  const matches = (a: Schema['DispatchAssignment']) =>
    orderId ? a.order_ids.includes(orderId) : a.route_plan_id === route?.id;
  const planned = plan?.assignments.find(matches);
  const riderId =
    (kind === 'rider' ? id : route?.rider_id) ??
    target?.assigned_rider_id ??
    planned?.rider_id;
  const rider = data?.riders.find((r) => r.id === riderId);
  const detail = useSnapshot(
    'riders',
    useCallback(
      async (signal: AbortSignal) => {
        if (!riderId || runId || planned) return;
        return (
          await apiClient.GET('/api/v1/riders/{rider_id}', {
            params: { path: { rider_id: riderId } },
            signal,
          })
        ).data;
      },
      [riderId, runId, planned],
    ),
  );
  const assignment = planned ?? detail?.data?.assignments.find(matches);
  const storeId =
    (kind === 'store' ? id : assignment?.store_id) ??
    route?.store_id ??
    target?.assigned_store_id;
  const store = data?.stores.find((s) => s.id === storeId);
  const closest = target && data ? nearest(target, data.stores) : null;
  const reasons = assignment?.decision_reasons ?? [];
  const rejected = assignment
    ? reasons.filter(({ code }) =>
        [
          'STORE_NOT_OPEN',
          'STORE_LOAD_LIMIT',
          'INSUFFICIENT_STOCK',
          'RIDER_UNAVAILABLE',
          'RIDER_CAPACITY_LIMIT',
          'RIDER_SAFETY_LIMIT',
          'ORDER_SLA_LIMIT',
          'BATCH_SLA_LIMIT',
          'BATCH_ROUTE_LIMIT',
        ].includes(code),
      )
    : (plan?.unassigned_orders.find((o) => o.order_id === orderId)
        ?.decision_reasons ?? []);
  const members = route?.order_ids ?? assignment?.order_ids ?? [];
  const label = (key: string) => {
    const index = data?.orders.findIndex((o) => o.id === key);
    return formatOrderLabel(
      key,
      index != null && index >= 0 ? index : undefined,
    );
  };
  const value = (code: string, unit: string, scale = 1) => {
    const n = reasons.find((r) => r.code === code)?.value;
    return n == null ? '—' : (n / scale).toFixed(1) + unit;
  };
  const prediction =
    route?.stops.find((s) => s.order_id === orderId && s.stop_type !== 'pickup')
      ?.estimated_arrival_at ?? target?.predicted_eta_at;
  const risk =
    prediction && target
      ? Date.parse(prediction) > Date.parse(target.sla_deadline_at)
        ? 'Late estimate'
        : 'Within deadline'
      : '—';
  return (
    <aside className="ops-drawer" aria-label="Dispatch details">
      <header>
        <h2>{orderId ? label(orderId) : 'Dispatch details'}</h2>
        <button onClick={close} aria-label="Close dispatch details">
          ×
        </button>
      </header>
      {id && (
        <>
          <small>Chosen Dark Store</small>
          <strong>
            {storeId
              ? formatStoreName(store?.store_code ?? storeId, store?.name)
              : 'Unassigned'}
          </strong>
          {storeId && closest && closest.id !== storeId && (
            <p className="ops-transfer">
              Store Transferred · Nearest by distance was {closest.name}
            </p>
          )}
          <h3>Score Breakdown</h3>
          <dl>
            <dt>Travel time</dt>
            <dd>{value('STORE_TRAVEL_TIME', ' min', 60)}</dd>
            <dt>Store load</dt>
            <dd>{value('STORE_LOAD_RATIO', '%')}</dd>
            <dt>Stock coverage</dt>
            <dd>{value('FULL_SKU_COVERAGE', '%')}</dd>
            <dt>SLA risk · ETA</dt>
            <dd>{risk}</dd>
          </dl>
          <small>Assigned Rider</small>
          <strong>
            {riderId ? formatRiderLabel(riderId, rider?.name) : 'Unassigned'}
          </strong>
          {members.length > 0 && (
            <p>
              {members.length > 1 ? 'Batch members' : 'Solo trip'} ·{' '}
              {members.map(label).join(', ')}
            </p>
          )}
          <h3>Stop-by-stop ETA · IST</h3>
          {route?.stops.length ? (
            <ol>
              {route.stops.map((stop) => (
                <li key={stop.sequence}>
                  <b>{formatStopTime(stop.estimated_arrival_at)}</b> ·{' '}
                  {stop.stop_type === 'pickup' ? 'Pickup' : 'Delivery'} ·{' '}
                  {label(stop.order_id)}
                </li>
              ))}
            </ol>
          ) : (
            <small>No route stops recorded.</small>
          )}
          <h3>Dispatch reasons</h3>
          {reasons.length ? (
            reasons.map((r) => (
              <span className="ops-reason" key={r.code}>
                {formatDecision(r)}
              </span>
            ))
          ) : (
            <small>
              {rejected.length
                ? 'No assignment. See constraints below.'
                : 'No decision recorded for this selection.'}
            </small>
          )}
          <details open={!!rejected.length}>
            <summary>Rejected Stores &amp; Riders</summary>
            {rejected.length ? (
              rejected.map((r) => <p key={r.code}>{formatDecision(r)}</p>)
            ) : (
              <p>No rejection details returned.</p>
            )}
          </details>
        </>
      )}
      <SavedRoute runId={runId} />
    </aside>
  );
}
