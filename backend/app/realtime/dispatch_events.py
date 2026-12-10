import json

from sqlalchemy import text
from sqlalchemy.orm import Session

from app.domain.enums import OperationEvent, OrderStatus, RiderStatus
from app.models.base import utc_now
from app.schemas.dispatch import DispatchPlan

OPERATIONS_CHANNEL = "hyperspeed_operations"


def queue_operation_events(session: Session, messages: list[dict[str, object]]) -> None:
    """PostgreSQL delivers NOTIFY messages only if the surrounding transaction commits."""
    if messages:
        session.execute(
            text(
                "SELECT pg_notify(:channel, value) "
                "FROM jsonb_array_elements_text(CAST(:messages AS jsonb))"
            ),
            {"channel": OPERATIONS_CHANNEL, "messages": json.dumps(messages)},
        )


def queue_dispatch_events(session: Session, plan: DispatchPlan) -> None:
    occurred_at = utc_now().isoformat()
    messages = []

    def add(event: OperationEvent, **data: object) -> None:
        messages.append({"event": event.value, "occurred_at": occurred_at, "data": data})

    plan_id = str(plan.dispatch_plan_id)
    add(OperationEvent.DISPATCH_PLAN_CREATED, dispatch_plan_id=plan_id)
    for assignment in plan.assignments:
        route_id = str(assignment.route_plan_id)
        rider_id, store_id = str(assignment.rider_id), str(assignment.store_id)
        add(
            OperationEvent.DISPATCH_ASSIGNMENT_UPDATED,
            dispatch_plan_id=plan_id,
            route_plan_id=route_id,
            rider_id=rider_id,
            store_id=store_id,
        )
        add(OperationEvent.ROUTE_UPDATED, route_plan_id=route_id)
        add(OperationEvent.RIDER_STATUS_UPDATED, rider_id=rider_id, status=RiderStatus.ASSIGNED)
        add(OperationEvent.STORE_LOAD_UPDATED, store_id=store_id, dispatch_plan_id=plan_id)
        add(OperationEvent.STORE_INVENTORY_UPDATED, store_id=store_id, dispatch_plan_id=plan_id)
        for order_id in assignment.order_ids:
            add(
                OperationEvent.ORDER_STATUS_UPDATED,
                order_id=str(order_id),
                status=OrderStatus.ASSIGNED,
            )
            add(OperationEvent.ORDER_ETA_UPDATED, order_id=str(order_id))
    queue_operation_events(session, messages)
