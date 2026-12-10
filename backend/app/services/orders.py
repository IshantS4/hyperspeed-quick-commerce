from datetime import datetime, timedelta
from uuid import UUID, uuid4

from sqlalchemy import func
from sqlalchemy.orm import Session
from sqlalchemy.sql.elements import ColumnElement

from app.core.config import Settings
from app.domain.eligibility import rider_is_eligible, store_is_eligible
from app.domain.enums import EtaStatus, OperationEvent, OrderStatus, RiderStatus, SlaState
from app.domain.state_machine import ACTIVE_STATUSES, validate_order_transition
from app.models import EtaPrediction as EtaRecord
from app.models import Order as OrderRecord
from app.models import OrderItem as ItemRecord
from app.models import Rider
from app.models.base import utc_now
from app.realtime.events import operation, queue_operation_events
from app.repositories import fleet, orders
from app.repositories.sla import sla_clause
from app.schemas.common import Coordinate, PaginationEnvelope
from app.schemas.orders import (
    EtaPrediction,
    Order,
    OrderCreateRequest,
    OrderCreateResponse,
    OrderEtaResponse,
    OrderItem,
)
from app.services.inventory import reserve_stock, settle_reservation

STOCK_HELD_STATES = (
    OrderStatus.ACCEPTED,
    OrderStatus.PICKING,
    OrderStatus.READY_FOR_DISPATCH,
    OrderStatus.ASSIGNED,
)


def eta_response(order: OrderRecord, prediction: EtaRecord | None) -> OrderEtaResponse:
    eta = (
        EtaPrediction.model_validate(prediction, from_attributes=True)
        if prediction is not None
        else None
    )
    status = (
        EtaStatus.AVAILABLE
        if eta
        else (EtaStatus.PENDING if order.status in ACTIVE_STATUSES else EtaStatus.UNAVAILABLE)
    )
    return OrderEtaResponse(eta=eta, eta_status=status, is_simulated=order.is_simulated)


def order_response(order: OrderRecord, prediction: EtaRecord | None) -> Order:
    eta = eta_response(order, prediction)
    return Order(
        id=order.id,
        order_code=order.order_code,
        status=order.status,
        priority=order.priority,
        customer_location=Coordinate.model_validate(order.customer_location),
        delivery_address_label=order.delivery_address_label,
        items=[OrderItem.model_validate(item, from_attributes=True) for item in order.items],
        placed_at=order.placed_at,
        sla_deadline_at=order.sla_deadline_at,
        assigned_store_id=order.assigned_store_id,
        assigned_rider_id=order.assigned_rider_id,
        batch_id=order.batch_id,
        route_plan_id=order.route_plan_id,
        predicted_eta_at=eta.eta.predicted_eta_at if eta.eta else None,
        eta_seconds=eta.eta.eta_seconds if eta.eta else None,
        eta_status=eta.eta_status,
        delivered_at=order.delivered_at,
        is_simulated=order.is_simulated,
    )


def create_order(
    session: Session, payload: OrderCreateRequest, settings: Settings
) -> OrderCreateResponse:
    placed_at = utc_now()
    order_id = uuid4()
    order = OrderRecord(
        id=order_id,
        order_code=f"ORD-{order_id.hex.upper()}",
        status=OrderStatus.PLACED,
        priority=payload.priority,
        latitude=payload.customer_location.latitude,
        longitude=payload.customer_location.longitude,
        delivery_address_label=payload.delivery_address_label,
        placed_at=placed_at,
        sla_deadline_at=placed_at + timedelta(seconds=settings.order_sla_seconds),
        is_simulated=payload.is_simulated,
        items=[
            ItemRecord(sku_id=sku_id, quantity=quantity)
            for sku_id, quantity in payload.quantities_by_sku().items()
        ],
    )
    session.add(order)
    session.flush()
    queue_operation_events(session, [operation(OperationEvent.ORDER_CREATED, order_id=order.id)])
    return OrderCreateResponse(
        order=order_response(order, None),
        eta=None,
        eta_status=EtaStatus.PENDING,
        is_simulated=order.is_simulated,
    )


def list_orders(
    session: Session,
    settings: Settings,
    *,
    page: int,
    page_size: int,
    status: OrderStatus | None,
    zone: str | None,
    sla_state: SlaState | None,
    is_simulated: bool | None,
) -> PaginationEnvelope[Order]:
    filters: list[ColumnElement[bool]] = []
    if status is not None:
        filters.append(OrderRecord.status == status)
    if zone is not None:
        filters.append(func.lower(OrderRecord.delivery_address_label) == func.lower(zone))
    if sla_state is not None:
        filters.append(sla_clause(sla_state, utc_now(), settings.sla_at_risk_window_seconds))
    if is_simulated is not None:
        filters.append(OrderRecord.is_simulated == is_simulated)
    total, rows = orders.list_orders(session, filters, (page - 1) * page_size, page_size)
    return PaginationEnvelope[Order](
        items=[order_response(record, eta) for record, eta in rows],
        total=total,
        page=page,
        page_size=page_size,
    )


def transition_order(
    session: Session,
    order_id: UUID,
    target: OrderStatus,
    settings: Settings,
    *,
    store_id: UUID | None = None,
    rider_id: UUID | None = None,
    expected_work_seconds: int = 0,
    now: datetime | None = None,
) -> OrderRecord:
    """Apply lifecycle and resource changes in the caller's transaction."""
    order = orders.lock_order(session, order_id)
    if order is None:
        raise LookupError("Order does not exist.")
    validate_order_transition(order.status, target)
    now = now or utc_now()
    rider = None
    if target in (OrderStatus.OUT_FOR_DELIVERY, OrderStatus.DELIVERED, OrderStatus.CANCELLED):
        if order.assigned_rider_id is not None:
            rider = fleet.lock_rider(session, order.assigned_rider_id)
            if rider is None or rider.current_order_count <= 0:
                raise ValueError("The order has no active rider load.")
        if target == OrderStatus.OUT_FOR_DELIVERY and (
            rider is None or rider.status in (RiderStatus.OFFLINE, RiderStatus.ON_BREAK)
        ):
            raise ValueError("The assigned rider is unavailable.")

    original_rider_status = rider.status if rider is not None else None
    if target == OrderStatus.ACCEPTED:
        accept_order(session, order, store_id)
    elif target in (OrderStatus.PICKED_UP, OrderStatus.CANCELLED) and (
        order.status in STOCK_HELD_STATES
    ):
        finish_store_work(session, order, consume=target == OrderStatus.PICKED_UP)

    if target == OrderStatus.ASSIGNED:
        rider = fleet.lock_rider(session, rider_id) if rider_id is not None else None
        if (
            rider is None
            or rider.is_simulated != order.is_simulated
            or not rider_is_eligible(
                rider, now, settings, expected_work_seconds=expected_work_seconds
            )
        ):
            raise ValueError("An eligible rider is required to assign this order.")
        rider.current_order_count += 1
        rider.status = RiderStatus.ASSIGNED
        order.assigned_rider_id = rider.id
    elif rider is not None:
        update_rider_work(rider, target)

    if target == OrderStatus.DELIVERED:
        order.delivered_at = now
    order.status = target
    messages = [operation(OperationEvent.ORDER_STATUS_UPDATED, order_id=order.id, status=target)]
    if rider is not None and rider.status != original_rider_status:
        messages.append(
            operation(OperationEvent.RIDER_STATUS_UPDATED, rider_id=rider.id, status=rider.status)
        )
    queue_operation_events(session, messages)
    return order


def accept_order(session: Session, order: OrderRecord, store_id: UUID | None) -> None:
    store = fleet.lock_store(session, store_id) if store_id is not None else None
    if store is None or store.is_simulated != order.is_simulated or not store_is_eligible(store):
        raise ValueError("An eligible store is required to accept this order.")
    reserve_stock(session, store.id, {item.sku_id: item.quantity for item in order.items})
    store.current_load += 1
    order.assigned_store_id = store.id
    queue_store_changes(session, store.id, store.current_load)


def finish_store_work(session: Session, order: OrderRecord, *, consume: bool) -> None:
    store = fleet.lock_store(session, order.assigned_store_id) if order.assigned_store_id else None
    if store is None or store.current_load <= 0:
        raise ValueError("The order has no active store load to settle.")
    settle_reservation(
        session, store.id, {item.sku_id: item.quantity for item in order.items}, consume=consume
    )
    store.current_load -= 1
    queue_store_changes(session, store.id, store.current_load)


def queue_store_changes(session: Session, store_id: UUID, current_load: int) -> None:
    queue_operation_events(
        session,
        [
            operation(
                OperationEvent.STORE_LOAD_UPDATED, store_id=store_id, current_load=current_load
            ),
            operation(OperationEvent.STORE_INVENTORY_UPDATED, store_id=store_id),
        ],
    )


def update_rider_work(rider: Rider, target: OrderStatus) -> None:
    if target == OrderStatus.OUT_FOR_DELIVERY:
        rider.status = RiderStatus.ON_DELIVERY
        return
    rider.current_order_count -= 1
    if rider.current_order_count == 0 and rider.status in (
        RiderStatus.ASSIGNED,
        RiderStatus.ON_DELIVERY,
    ):
        rider.status = RiderStatus.AVAILABLE
