import type { Run, Order } from '../../api/pairedArenaApi';
import { formatDecision } from '../../utils/displayLabels';
import { metres, type Leg } from '../../utils/roadRouting';
import type { Replay } from './OrderRouteCompareModal';
import type { Row, Side } from './orderComparison';
import { minutes } from './Scoreboard';

const statuses: Record<Order['status'], string> = {
  placed: 'Placed',
  accepted: 'Accepted',
  picking: 'Picking',
  ready_for_dispatch: 'Ready for dispatch',
  assigned: 'Assigned',
  picked_up: 'Picked up',
  out_for_delivery: 'Out for delivery',
  delivered: 'Delivered',
  cancelled: 'Cancelled',
};
const disruptions = {
  rain: 'Rain',
  demand_surge: 'Demand surge',
  store_stock_out: 'Store stock-out',
  rider_shortage: 'Rider shortage',
};
function clock(seconds: number) {
  const n = Math.round(seconds);
  return [Math.floor(n / 60), n % 60]
    .map((v) => String(v).padStart(2, '0'))
    .join(':');
}

export function timing(side: Side, run: Run) {
  const duration = run.scenario?.simulation_day_seconds;
  const remaining = (side.cutoff - Date.parse(side.order.placed_at)) / 1000;
  if (
    !duration ||
    !Number.isFinite(remaining) ||
    remaining < 0 ||
    remaining > duration
  )
    return;
  const placed = duration - remaining;
  const deadline =
    duration + (Date.parse(side.order.sla_deadline_at) - side.cutoff) / 1000;
  const atPlacement = run.disruptions?.filter(
    (d) =>
      d.starts_at_seconds <= placed &&
      placed < d.starts_at_seconds + (d.duration_seconds ?? 0),
  );
  const labels = [
    ...new Set(atPlacement?.map((d) => disruptions[d.disruption_type])),
  ];
  return (
    'Placed at ' +
    clock(placed) +
    ' of ' +
    clock(duration) +
    ' window' +
    (Number.isFinite(deadline) && deadline >= placed
      ? ' · SLA deadline ' + clock(deadline)
      : '') +
    (labels.length
      ? ' · Active at placement: ' + labels.join(', ')
      : ' · No active disruptions recorded at placement')
  );
}

function distance(leg: Leg) {
  return leg.points.reduce(
    (sum, p, i, all) => (i ? sum + metres(all[i - 1]!, p) : sum),
    0,
  );
}
const km = (length: number) => (length / 1000).toFixed(2) + ' km';
const offline = (leg: Leg) => leg.source === 'Offline direct estimate';
const legLabel = (leg?: Leg) =>
  leg ? km(distance(leg)) + (offline(leg) ? ' (direct estimate)' : '') : '—';

export function legStats({ side, pickup, delivery }: Replay) {
  const unassigned =
    !side.order.assigned_rider_id || side.order.status === 'cancelled';
  const reference = delivery?.source === 'Nearest store reference';
  const total =
    !unassigned &&
    side.delivered &&
    !reference &&
    pickup &&
    delivery &&
    !offline(pickup) &&
    !offline(delivery);
  return {
    pickup: unassigned ? 'No rider assigned' : legLabel(pickup),
    delivery: reference
      ? km(distance(delivery)) +
        ' (Store → Customer only · straight line · not dispatched)'
      : legLabel(delivery),
    total: total ? km(distance(pickup) + distance(delivery)) : '—',
  };
}

export function RouteStats({ replay }: { replay: Replay }) {
  const { side, delivery } = replay;
  const reference = delivery?.source === 'Nearest store reference';
  const legs = legStats(replay);
  return (
    <>
      {side.reason && (
        <div className="route-warning">
          {side.reason}
          {reference && (
            <>
              {' '}
              Nearest store is {km(distance(delivery))} away in a straight line.
              No rider was assigned.
            </>
          )}
        </div>
      )}
      <dl className="route-stats">
        <div>
          <dt>{reference ? 'Nearest store' : 'Store'}</dt>
          <dd>{side.storeName}</dd>
        </div>
        <div>
          <dt>Rider</dt>
          <dd>{side.riderName}</dd>
        </div>
        <div>
          <dt>Status</dt>
          <dd>{statuses[side.order.status]}</dd>
        </div>
        <div>
          <dt>{side.delivered ? 'Delivery time' : 'ETA at cutoff'}</dt>
          <dd>
            {minutes(
              side.delivered
                ? side.time
                : side.order.eta_seconds == null
                  ? null
                  : side.order.eta_seconds / 60,
            )}
          </dd>
        </div>
      </dl>
      <dl className="leg-stats">
        <div>
          <dt>Pickup (Rider → Store)</dt>
          <dd>{legs.pickup}</dd>
        </div>
        <div>
          <dt>Delivery (Store → Customer)</dt>
          <dd>{legs.delivery}</dd>
        </div>
        <div>
          <dt>Total road trip</dt>
          <dd>{legs.total}</dd>
        </div>
      </dl>
    </>
  );
}

function result(row: Row) {
  const { a, b } = row;
  if (!a || !b) return 'One snapshot is missing this order';
  if (row.bothFailed) return 'Both undelivered';
  if (!a.delivered) return 'HyperSpeed rescued this order';
  if (!b.delivered) return 'Only Baseline delivered';
  if (a.time == null || b.time == null)
    return 'Both delivered · Time difference unavailable';
  const ms = Math.round(row.gap * 60000);
  if (ms === 0) return 'Same delivery time';
  return (
    (ms > 0 ? 'HyperSpeed' : 'Baseline') +
    ' ' +
    (Math.abs(ms) < 60000
      ? Math.abs(ms) / 1000 + ' s'
      : minutes(Math.abs(ms) / 60000)) +
    ' faster'
  );
}
function Facts({
  side,
  run,
  replay,
}: {
  side?: Side;
  run: Run;
  replay?: Replay;
}) {
  if (!side) return <p>Order absent from this run.</p>;
  const { order, batchSize } = side;
  const sample = run.dispatch_sample;
  const reason =
    sample?.route.order_ids.includes(order.id) &&
    sample.route.id === order.route_plan_id
      ? sample.decision_reasons.find((r) =>
          [
            'SERVICE_AREA_STORE',
            'NEAREST_ELIGIBLE_STORE',
            'FIRST_AVAILABLE_RIDER',
            'BATCH_SAVINGS',
          ].includes(r.code),
        )
      : undefined;
  const dispatched = !!order.assigned_rider_id && order.status !== 'cancelled';
  const lengths = replay && legStats(replay);
  return (
    <div>
      <strong>
        {run.mode === 'baseline' ? 'Baseline' : 'HyperSpeed'} ·{' '}
        {statuses[order.status]}
        {side.time != null && ' in ' + minutes(side.time)}
      </strong>
      {side.reason && <p>{side.reason}</p>}
      {dispatched && (
        <p>
          {batchSize && batchSize > 1
            ? 'Batched onto ' +
              side.riderName +
              ' (batch of ' +
              batchSize +
              ' orders)'
            : (batchSize === 1 ? 'Solo trip · ' : '') + side.riderName}{' '}
          · {side.storeName}
          {side.previous && ' · Previous drop-off recorded'}
        </p>
      )}
      {side.delivered && lengths && (
        <p>
          Pickup {lengths.pickup} · Delivery {lengths.delivery}
        </p>
      )}
      {!side.delivered && <p>{timing(side, run)}</p>}
      {reason && <p>Dispatch record · {formatDecision(reason)}</p>}
    </div>
  );
}

export function DecisionBreakdown({
  row,
  baseline,
  optimized,
  routes,
}: {
  row: Row;
  baseline: Run;
  optimized: Run;
  routes?: (Replay | undefined)[];
}) {
  const { a, b } = row;
  const stores =
    a?.order.assigned_store_id && b?.order.assigned_store_id
      ? a.order.assigned_store_id === b.order.assigned_store_id
        ? 'Same store'
        : 'Store change · ' + a.storeName + ' → ' + b.storeName
      : b?.order.assigned_store_id &&
          b.nearest &&
          b.nearest !== b.order.assigned_store_id
        ? 'HyperSpeed used a different store from the nearest one'
        : undefined;
  return (
    <section
      className="decision-breakdown"
      aria-label="Decision and time breakdown"
    >
      <div className="arena-line">
        <h3>Decision &amp; Time Breakdown</h3>
        <strong>{result(row)}</strong>
      </div>
      <div className="arena-split">
        <Facts side={a} run={baseline} replay={routes?.[0]} />
        <Facts side={b} run={optimized} replay={routes?.[1]} />
      </div>
      {stores && (
        <p>
          <b>Store choice</b> · {stores}
        </p>
      )}
      {(a?.delivered || b?.delivered) && (
        <p className="route-disclaimer">
          Delivery times run from placement to delivery. Distances follow the
          replay
          {a?.batched || b?.batched ? ' and may omit other batch stops' : ''}.
        </p>
      )}
    </section>
  );
}

export function MapLegend() {
  return (
    <div className="route-legend" aria-label="Map legend">
      <span>
        <i /> Dashed amber · Rider → Dark Store (Pickup)
      </span>
      <span>
        <i /> Solid cyan · Dark Store → Customer (Delivery)
      </span>
      <span>🟣 Store</span>
      <span>🛵 Rider</span>
      <span>🔴 Customer</span>
    </div>
  );
}
