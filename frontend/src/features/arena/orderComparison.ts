import type { Order, Run } from '../../api/pairedArenaApi';
import {
  formatRiderLabel,
  formatSimulationStore,
} from '../../utils/displayLabels';
import { metres, point } from '../../utils/roadRouting';

export function cutoffReason(
  order: Order,
  run: Run | undefined,
  cutoff: number,
) {
  if (order.status === 'delivered') return '';
  if (order.status === 'cancelled')
    return 'Cancelled because the order was still unassigned at its SLA deadline.';
  if (
    order.status === 'assigned' ||
    order.status === 'picked_up' ||
    order.status === 'out_for_delivery' ||
    order.assigned_rider_id
  )
    return 'In transit when simulation window ended';
  const remaining = (cutoff - Date.parse(order.placed_at)) / 1000;
  const duration = run?.scenario?.simulation_day_seconds;
  if (
    order.status === 'placed' &&
    duration &&
    remaining >= 0 &&
    remaining <= 900
  )
    return (
      'Arrived near end of ' +
      duration / 60 +
      '-min window (unassigned before cutoff)'
    );
  const event = run?.disruptions?.find((d) =>
    d.adaptations.some((a) => a.affected_order_ids?.includes(order.id)),
  );
  const active = run?.disruptions?.find(
    (d) =>
      duration &&
      d.starts_at_seconds <= duration - remaining &&
      duration - remaining < d.starts_at_seconds + (d.duration_seconds ?? 0),
  );
  const context = event ?? active;
  if (context) {
    const label = {
      rain: 'rain',
      store_stock_out: 'store stock-out',
      rider_shortage: 'rider shortage',
      demand_surge: 'demand surge',
    }[context.disruption_type];
    return (
      'Unassigned at cutoff · ' +
      label +
      (event ? ' affected this order' : ' active in run at arrival')
    );
  }
  return 'Unassigned at cutoff · No rejection reason recorded';
}

export function outcomes(
  orders: Order[],
  run: Run | undefined,
  cutoff: number,
) {
  const groups = new Map<string, number>();
  const group = (o: Order) => o.batch_id || o.route_plan_id;
  for (const order of orders) {
    const id = group(order);
    if (id) groups.set(id, (groups.get(id) ?? 0) + 1);
  }
  // A rider remains at the last delivery until the next trip. Group all
  // stops of one route before advancing the inferred origin.
  const previous = new Map<string, ReturnType<typeof point>>();
  const origins = new Map<string, ReturnType<typeof point> | undefined>();
  for (const o of [...orders].sort(
    (a, b) =>
      (Date.parse(a.delivered_at ?? '') || Infinity) -
      (Date.parse(b.delivered_at ?? '') || Infinity),
  )) {
    if (!o.assigned_rider_id || !o.route_plan_id) continue;
    if (!origins.has(o.route_plan_id))
      origins.set(o.route_plan_id, previous.get(o.assigned_rider_id));
    if (o.delivered_at && o.customer_location)
      previous.set(o.assigned_rider_id, point(o.customer_location));
  }
  const stores = run?.scenario?.stores ?? [];
  const affected = new Set(
    run?.disruptions
      ?.filter((d) => d.disruption_type === 'store_stock_out')
      .flatMap((d) => d.adaptations.flatMap((a) => a.affected_order_ids ?? [])),
  );
  return new Map(
    orders.map((order) => {
      const customer =
        order.customer_location && point(order.customer_location);
      const nearest = customer
        ? stores.reduce<(typeof stores)[number] | undefined>(
            (best, s) =>
              !best ||
              metres(customer, point(s.location)) <
                metres(customer, point(best.location))
                ? s
                : best,
            undefined,
          )
        : undefined;
      const store = order.assigned_store_id
        ? stores.find((s) => s.store_id === order.assigned_store_id)
        : nearest;
      const storeId = order.assigned_store_id ?? store?.store_id;
      const elapsed =
        (Date.parse(order.delivered_at ?? '') - Date.parse(order.placed_at)) /
        60000;
      const delivered = order.status === 'delivered';
      const sample = run?.dispatch_sample?.route;
      const batchSize = sample?.order_ids.includes(order.id)
        ? sample.order_ids.length
        : groups.get(group(order) ?? '');
      return [
        order.id,
        {
          order,
          customer,
          previous: origins.get(order.route_plan_id ?? ''),
          store: store && point(store.location),
          nearest: nearest?.store_id,
          storeName: storeId
            ? formatSimulationStore(
                storeId,
                stores.findIndex((s) => s.store_id === storeId),
              )
            : '—',
          riderName: formatRiderLabel(order.assigned_rider_id),
          delivered,
          time:
            delivered && Number.isFinite(elapsed) && elapsed >= 0
              ? elapsed
              : null,
          cutoff,
          batchSize,
          batched: (batchSize ?? 0) > 1,
          stock: affected.has(order.id),
          reason: cutoffReason(order, run, cutoff),
        },
      ] as const;
    }),
  );
}
export type Side =
  ReturnType<typeof outcomes> extends Map<string, infer T> ? T : never;

export function pairOrders(
  before: Order[],
  after: Order[],
  baseline?: Run,
  optimized?: Run,
  leftEnd = NaN,
  rightEnd = NaN,
) {
  const left = outcomes(before, baseline, leftEnd),
    right = outcomes(after, optimized, rightEnd);
  return Array.from(new Set([...left.keys(), ...right.keys()]), (id, index) => {
    const a = left.get(id),
      b = right.get(id);
    const reference = a?.order.assigned_store_id ?? b?.nearest;
    const transfer = !!(
      reference &&
      b?.order.assigned_store_id &&
      reference !== b.order.assigned_store_id
    );
    const rescue = !!a && !a.delivered && !!b?.delivered;
    const gap = a?.time != null && b?.time != null ? a.time - b.time : 0;
    const bothFailed = !!a && !!b && !a.delivered && !b.delivered;
    const win =
      rescue ||
      !!(
        a?.delivered &&
        b?.delivered &&
        (gap > 0 || transfer || (!a.batched && b.batched))
      );
    const rank = rescue
      ? 0
      : win
        ? 1
        : a?.delivered && b?.delivered
          ? 2
          : bothFailed
            ? 4
            : 3;
    const alerts = [
      transfer ? 'Store transferred' : '',
      rescue ? 'Rescued by HyperSpeed' : '',
      gap > 0 ? 'Faster delivery' : '',
      b?.batched ? 'Batched' : '',
      a?.stock ? 'Baseline stock-out impact' : '',
      b?.stock ? 'HyperSpeed stock-out impact' : '',
    ].filter(Boolean);
    return {
      id,
      index,
      a,
      b,
      transfer,
      win,
      bothFailed,
      rank,
      gap,
      alerts,
      conflict: !a?.delivered || !b?.delivered,
    };
  });
}
export type Row = ReturnType<typeof pairOrders>[number];
export function compareRows(a: Row, b: Row) {
  return (
    a.rank - b.rank ||
    Math.abs(b.gap) - Math.abs(a.gap) ||
    Number(b.transfer) - Number(a.transfer)
  );
}
