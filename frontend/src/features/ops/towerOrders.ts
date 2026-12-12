import { useEffect, useState } from 'react';
import { nearest, type Order, type dispatch } from '../../api/pairedArenaApi';
import {
  formatDecision,
  formatEtaDisplay,
  formatRiderLabel,
  formatStoreName,
} from '../../utils/displayLabels';
import {
  point,
  savedLegs,
  road,
  type Point,
  type Leg,
} from '../../utils/roadRouting';
import { outcomes } from '../arena/orderComparison';
import type { Source } from './towerSources';

type Plan = Awaited<ReturnType<typeof dispatch>>;
export function assigned(o: Order) {
  return (
    !!o.assigned_rider_id ||
    ['assigned', 'picked_up', 'out_for_delivery', 'delivered'].includes(
      o.status,
    )
  );
}
export function towerOrders(source?: Source, plan?: Plan) {
  if (!source) return [];
  const { data, run, cutoff } = source;
  const details = run ? outcomes(data.orders, run, cutoff) : undefined;
  const routes = new Map(data.routes.map((r) => [r.id, r]));
  const stores = new Map(data.stores.map((s) => [s.id, s]));
  const riders = new Map(data.riders.map((r) => [r.id, r]));
  const rejected = new Map(
    plan?.unassigned_orders.map((o) => [o.order_id, o.decision_reasons[0]]),
  );
  const groups = new Map<string, number>();
  for (const o of data.orders) {
    const group = o.batch_id || o.route_plan_id;
    if (group) groups.set(group, (groups.get(group) ?? 0) + 1);
  }
  return data.orders.map((order, index) => {
    const side = details?.get(order.id);
    const hasRider = assigned(order);
    const store = stores.get(order.assigned_store_id ?? '');
    const rider = riders.get(order.assigned_rider_id ?? '');
    const route = routes.get(order.route_plan_id ?? '');
    const reason = rejected.get(order.id);
    const elapsed =
      (Date.parse(order.delivered_at ?? '') - Date.parse(order.placed_at)) /
      60000;
    const time =
      order.status === 'delivered' && Number.isFinite(elapsed) && elapsed >= 0
        ? elapsed.toFixed(1) + ' min'
        : formatEtaDisplay(
            order.eta_seconds == null
              ? order.predicted_eta_at
              : order.eta_seconds / 60 + ' min',
            order.status,
            cutoff,
            order,
          );
    const explanation = hasRider
      ? ''
      : reason
        ? formatDecision(reason)
        : order.status === 'cancelled'
          ? 'Order cancelled'
          : run?.status === 'completed' && side
            ? side.reason
            : Date.parse(order.sla_deadline_at) < cutoff
              ? 'SLA window missed · No rider assigned'
              : 'Awaiting dispatch · No rider assigned';
    return {
      index,
      order,
      hasRider,
      time,
      explanation,
      route,
      store,
      rider,
      side,
      batched:
        hasRider &&
        ((route?.order_ids.length ?? 0) > 1 ||
          (groups.get(order.batch_id || order.route_plan_id || '') ?? 0) > 1),
      storeName:
        side?.storeName ??
        formatStoreName(
          store?.store_code ?? order.assigned_store_id,
          store?.name,
        ),
      riderName:
        side?.riderName ??
        formatRiderLabel(order.assigned_rider_id, rider?.name),
    };
  });
}
export type Card = ReturnType<typeof towerOrders>[number];
export type Filter = 'Assigned' | 'Unassigned' | 'All';
export function groupOrders(rows: Card[], filter?: Filter, selected?: string) {
  const assignedRows = rows.filter((r) => r.hasRider);
  const groups = {
    Assigned: assignedRows,
    Unassigned: rows.filter((r) => !r.hasRider),
    All: rows,
  };
  const requested = rows.find((r) => r.order.id === selected);
  const active =
    filter ??
    (requested && !requested.hasRider
      ? 'Unassigned'
      : assignedRows.length
        ? 'Assigned'
        : 'All');
  const visible = groups[active];
  const card =
    visible.find((r) => r === requested) ??
    visible.find((r) => r.hasRider) ??
    visible[0];
  return {
    groups,
    active,
    card,
    visible,
    batched: assignedRows.filter((r) => r.batched).length,
  };
}

export type Focus = {
  key: string;
  customer: Point;
  store?: Point;
  storeId?: string;
  start?: Point;
  pickup?: Leg;
  delivery?: Leg;
  diagnostic?: boolean;
  origin?: string;
};
export function focusInput(card: Card, source: Source) {
  const { order, hasRider, route, side, rider } = card;
  const customer = point(order.customer_location);
  const key = [
    source.run?.id ?? 'live',
    order.id,
    order.assigned_store_id,
    order.assigned_rider_id,
    order.route_plan_id,
  ].join('/');
  if (!hasRider) {
    const nearestId = nearest(order, source.data.stores)?.id;
    const store = source.data.stores.find((s) => s.id === nearestId);
    return {
      key,
      customer,
      storeId: nearestId,
      store: store && point(store.location),
      diagnostic: true,
    };
  }
  const store = card.store ? point(card.store.location) : side?.store;
  const saved = store ? savedLegs(route, store, customer) : {};
  const recorded = saved.pickup?.[0] ?? saved.origin;
  const initial = source.run?.scenario?.riders.find(
    (r) => r.rider_id === order.assigned_rider_id,
  )?.location;
  const start =
    recorded ??
    side?.previous ??
    (initial
      ? point(initial)
      : !source.run && rider
        ? point(rider.current_location)
        : undefined);
  const origin = recorded
    ? 'Recorded start'
    : side?.previous
      ? 'Start inferred from previous drop-off'
      : initial
        ? 'Scenario start'
        : start
          ? 'Current rider location'
          : 'Pickup origin unavailable';
  return {
    key,
    customer,
    store,
    storeId: order.assigned_store_id ?? undefined,
    start,
    origin,
    saved,
  };
}

type Input = ReturnType<typeof focusInput>;
export async function resolveFocus(input: Input): Promise<Focus> {
  const { store, customer } = input;
  if (!store || input.diagnostic) return input;
  const { start, saved } = input;
  const [pickup, delivery] = await Promise.all([
    start ? road(start, store, saved.pickup) : undefined,
    road(store, customer, saved?.delivery),
  ]);
  return {
    ...input,
    pickup,
    delivery,
    customer: delivery.points.at(-1) ?? customer,
  };
}

export function useFocus(card?: Card, source?: Source) {
  // Keep identical route inputs stable across feed refreshes. Never replay the
  // preceding order while another policy or another order is loading.
  const serialized =
    card && source ? JSON.stringify(focusInput(card, source)) : undefined;
  const [result, setResult] = useState<{ serialized: string; focus: Focus }>();
  useEffect(() => {
    if (!serialized) return;
    let active = true;
    void resolveFocus(JSON.parse(serialized) as Input).then((focus) => {
      if (active) setResult({ serialized, focus });
    });
    return () => {
      active = false;
    };
  }, [serialized]);
  return serialized === result?.serialized ? result?.focus : undefined;
}
