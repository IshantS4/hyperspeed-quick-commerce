from collections import defaultdict
from dataclasses import dataclass
from datetime import datetime
from math import isfinite
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload

from app.domain.enums import DisruptionType, OrderPriority, OrderStatus
from app.models import InventoryItem, Order, Rider, Store
from app.models.simulation import DisruptionEvent
from app.schemas.common import DecisionReason
from app.schemas.dispatch import DispatchOptimizeRequest, UnassignedOrder

RESERVED_DISPATCH_STATES = (
    OrderStatus.ACCEPTED,
    OrderStatus.PICKING,
    OrderStatus.READY_FOR_DISPATCH,
)
DISPATCHABLE = (OrderStatus.PLACED, *RESERVED_DISPATCH_STATES)
PRIORITY_ORDER = (OrderPriority.URGENT, OrderPriority.HIGH, OrderPriority.NORMAL, OrderPriority.LOW)


@dataclass
class DispatchSnapshot:
    orders: list[Order]
    stores: dict[UUID, Store]
    riders: dict[UUID, Rider]
    stock: dict[UUID, dict[str, InventoryItem]]
    unassigned: list[UnassignedOrder]


def load_snapshot(session: Session, payload: DispatchOptimizeRequest) -> DispatchSnapshot:
    statement = select(Order).where(Order.simulation_run_id == payload.simulation_run_id)
    if payload.order_ids:
        statement = statement.where(Order.id.in_(payload.order_ids))
    else:
        statement = statement.where(
            Order.status.in_(DISPATCHABLE), Order.assigned_rider_id.is_(None)
        )
    if payload.simulation_run_id is not None:
        statement = statement.where(Order.is_simulated)
    selected = {
        order.id: order
        for order in session.scalars(
            statement.options(selectinload(Order.items))
            .order_by(Order.id)
            .with_for_update()
            .execution_options(populate_existing=True)
        )
    }
    orders, unassigned = [], []
    for order_id in dict.fromkeys(payload.order_ids or selected):
        order = selected.get(order_id)
        if order and order.status in DISPATCHABLE and order.assigned_rider_id is None:
            orders.append(order)
            continue
        reason = DecisionReason(
            code="ORDER_NOT_DISPATCHABLE" if order else "ORDER_NOT_FOUND",
            message=(
                "Order is not awaiting dispatch."
                if order
                else "Order does not exist in this dispatch scope."
            ),
        )
        unassigned.append(UnassignedOrder(order_id=order_id, decision_reasons=[reason]))
    orders.sort(
        key=lambda order: (
            PRIORITY_ORDER.index(order.priority),
            order.sla_deadline_at,
            order.placed_at,
            order.id,
        )
    )
    modes = {order.is_simulated for order in orders}
    # Lifecycle writers lock orders, then riders, then stores, then stock.
    riders = {
        rider.id: rider
        for rider in session.scalars(
            select(Rider)
            .where(Rider.is_simulated.in_(modes))
            .order_by(Rider.id)
            .with_for_update()
            .execution_options(populate_existing=True)
        )
    }
    stores = session.scalars(
        select(Store)
        .where(Store.is_simulated.in_(modes))
        .order_by(Store.id)
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    store_by_id = {store.id: store for store in stores}
    skus = {item.sku_id for order in orders for item in order.items}
    stock: dict[UUID, dict[str, InventoryItem]] = defaultdict(dict)
    if store_by_id and skus:
        rows = session.scalars(
            select(InventoryItem)
            .where(InventoryItem.store_id.in_(store_by_id), InventoryItem.sku_id.in_(skus))
            .order_by(InventoryItem.store_id, InventoryItem.sku_id)
            .with_for_update()
            .execution_options(populate_existing=True)
        )
        for row in rows:
            stock[row.store_id][row.sku_id] = row
    return DispatchSnapshot(orders, store_by_id, riders, stock, unassigned)


def active_rain_multiplier(
    session: Session, run_id: UUID | None, now: datetime, default: float
) -> float:
    if run_id is None:
        return default
    events = session.scalars(
        select(DisruptionEvent).where(
            DisruptionEvent.run_id == run_id,
            DisruptionEvent.disruption_type == DisruptionType.RAIN,
            DisruptionEvent.occurred_at <= now,
        )
    )
    # Phase 3 uses regional rain; only unscoped events affect the full regional graph.
    return max(
        default,
        max(
            (
                event.multiplier
                for event in events
                if event.multiplier is not None
                and isfinite(event.multiplier)
                and not event.cell_ids
                and not event.affected_entity_ids
                and (
                    event.duration_seconds is None
                    or (now - event.occurred_at).total_seconds() < event.duration_seconds
                )
            ),
            default=1.0,
        ),
    )
