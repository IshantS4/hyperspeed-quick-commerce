from collections import Counter
from datetime import timedelta
from math import ceil
from uuid import UUID, uuid4

from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload

from app.domain.eligibility import rider_is_eligible
from app.domain.enums import OrderStatus, RiderStatus, StopType, StoreStatus
from app.domain.state_machine import NEXT_STATUS, validate_order_transition
from app.models import DispatchAssignment as AssignmentRecord
from app.models import DispatchPlan as PlanRecord
from app.models import EtaPrediction as EtaRecord
from app.models import OrderBatch, Store
from app.models import RoutePlan as RouteRecord
from app.models import RouteStop as StopRecord
from app.models.base import utc_now
from app.optimization.config import OptimizationConfig
from app.optimization.rider_matching import RiderOption
from app.schemas.common import DecisionReason
from app.schemas.dispatch import DispatchAssignment, DispatchPlan, RoutePlan, UnassignedOrder
from app.schemas.orders import EtaPrediction
from app.services.inventory import reserve_stock

from .dispatch_snapshot import RESERVED_DISPATCH_STATES, DispatchSnapshot


def stock_for(snapshot: DispatchSnapshot, store: Store, *, held: bool) -> dict[str, int]:
    return {
        sku: row.reserved_quantity if held else row.available_quantity - row.reserved_quantity
        for sku, row in snapshot.stock.get(store.id, {}).items()
    }


def persist_assignment(
    session: Session,
    record: PlanRecord,
    snapshot: DispatchSnapshot,
    option: RiderOption,
    route: RoutePlan,
    predictions: list[EtaPrediction],
    reasons: list[DecisionReason],
    config: OptimizationConfig,
) -> str | None:
    """Check the final route and locked resource totals before mutating any rows."""
    task, rider = option.task, option.rider
    store = task.store
    now = utc_now()
    delay = now - route.created_at
    orders = {order.id: order for order in task.orders}
    new_orders = [order for order in orders.values() if order.status == OrderStatus.PLACED]
    held_orders = [order for order in orders.values() if order.status in RESERVED_DISPATCH_STATES]
    if (
        store.status != StoreStatus.OPEN
        or store.current_load + len(new_orders) > store.load_capacity
        or store.current_load < len(held_orders)
    ):
        return "STORE_LOAD_LIMIT"
    if any(order.assigned_store_id != store.id for order in held_orders):
        return "ORDER_STORE_MISMATCH"
    if (
        len(new_orders) + len(held_orders) != len(orders)
        or any(order.assigned_rider_id is not None for order in orders.values())
        or any(order.is_simulated != store.is_simulated for order in orders.values())
    ):
        return "ORDER_NOT_DISPATCHABLE"
    stock_needed: Counter[str] = Counter()
    for batch_orders, held in ((new_orders, False), (held_orders, True)):
        needed: Counter[str] = Counter()
        for order in batch_orders:
            for item in order.items:
                needed[item.sku_id] += item.quantity
        available = stock_for(snapshot, store, held=held)
        if any(quantity > available.get(sku, 0) for sku, quantity in needed.items()):
            return "INSUFFICIENT_STOCK"
        if not held:
            stock_needed = needed

    if rider.is_simulated != store.is_simulated or not rider_is_eligible(
        rider,
        now,
        config.settings,
        order_count=len(orders),
        expected_work_seconds=ceil(route.total_duration_seconds),
    ):
        return "RIDER_SAFETY_LIMIT"
    if any(
        eta.predicted_eta_at + delay > orders[eta.order_id].sla_deadline_at for eta in predictions
    ):
        return "ORDER_SLA_LIMIT"
    if len(orders) > 1 and (
        len(orders) > config.settings.max_batch_order_count
        or route.total_duration_seconds > config.settings.max_batch_duration_seconds
        or route.total_distance_meters > config.settings.max_batch_distance_meters
        or now + timedelta(seconds=route.total_duration_seconds)
        > min(order.sla_deadline_at for order in orders.values())
    ):
        return "BATCH_ROUTE_LIMIT"
    picked_up: set[UUID] = set()
    delivered: set[UUID] = set()
    for stop in route.stops:
        if stop.stop_type == StopType.PICKUP:
            picked_up.add(stop.order_id)
        elif stop.order_id in picked_up:
            delivered.add(stop.order_id)
    if picked_up != orders.keys() or delivered != picked_up or len(route.stops) != 2 * len(orders):
        raise ValueError("Invalid route stop membership or precedence")

    if stock_needed:
        reserve_stock(session, store.id, stock_needed)
    store.current_load += len(new_orders)
    rider.current_order_count += len(orders)
    rider.status = RiderStatus.ASSIGNED
    route_record = RouteRecord(
        **route.model_dump(exclude={"order_ids", "stops", "created_at"}),
        created_at=now,
        stops=[
            StopRecord(
                **stop.model_dump(exclude={"location", "estimated_arrival_at"}),
                **stop.location.model_dump(),
                estimated_arrival_at=stop.estimated_arrival_at + delay,
            )
            for stop in route.stops
        ],
    )
    session.add(route_record)
    batch_id = uuid4() if len(orders) > 1 else None
    if batch_id:
        session.add(
            OrderBatch(
                id=batch_id,
                store_id=store.id,
                created_at=now,
                estimated_savings_seconds=task.estimated_savings_seconds,
                total_distance_meters=route.total_distance_meters,
                total_duration_seconds=route.total_duration_seconds,
            )
        )
    # Materialize these foreign-key targets before attaching their IDs to orders.
    session.flush()
    for eta in predictions:
        order = orders[eta.order_id]
        while order.status != OrderStatus.ASSIGNED:
            target = NEXT_STATUS[order.status]
            validate_order_transition(order.status, target)
            order.status = target
        order.assigned_store_id = store.id
        order.assigned_rider_id = rider.id
        order.batch_id = batch_id
        order.route_plan_id = route.id
        session.add(
            EtaRecord(
                **eta.model_dump(exclude={"predicted_eta_at", "calculated_at"}),
                predicted_eta_at=eta.predicted_eta_at + delay,
                calculated_at=now,
            )
        )
    record.assignments.append(
        AssignmentRecord(
            order_ids=route.order_ids,
            store_id=store.id,
            rider_id=rider.id,
            batch_id=batch_id,
            route_plan_id=route.id,
            predicted_eta_at=now + timedelta(seconds=route.total_duration_seconds),
            estimated_delivery_time_seconds=route.total_duration_seconds,
            estimated_distance_meters=route.total_distance_meters,
            decision_reasons=[reason.model_dump(mode="json") for reason in reasons],
        )
    )
    return None


def plan_response(record: PlanRecord) -> DispatchPlan:
    unassigned = [UnassignedOrder.model_validate(order) for order in record.unassigned_orders]
    return DispatchPlan(
        dispatch_plan_id=record.id,
        created_at=record.created_at,
        planning_window_seconds=record.planning_window_seconds,
        is_simulated=record.is_simulated,
        assignments=[
            DispatchAssignment.model_validate(assignment, from_attributes=True)
            for assignment in sorted(record.assignments, key=lambda item: item.order_ids)
        ],
        unassigned_order_ids=[order.order_id for order in unassigned],
        unassigned_orders=unassigned,
        diagnostics=record.diagnostics,
    )


def get_dispatch_plan(session: Session, plan_id: UUID) -> DispatchPlan | None:
    record = session.scalar(
        select(PlanRecord)
        .where(PlanRecord.id == plan_id)
        .options(selectinload(PlanRecord.assignments))
    )
    return plan_response(record) if record else None
