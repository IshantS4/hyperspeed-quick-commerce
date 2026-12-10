from collections.abc import Mapping
from uuid import UUID

from sqlalchemy.orm import Session

from app.domain.enums import OperationEvent, OrderStatus, RiderStatus
from app.realtime.events import operation, queue_operation_events
from app.schemas.dispatch import DispatchPlan


def queue_dispatch_events(
    session: Session, plan: DispatchPlan, changed_store_loads: Mapping[UUID, int]
) -> None:
    messages = []

    def add(event: OperationEvent, **data: object) -> None:
        messages.append(operation(event, **data))

    plan_id = str(plan.dispatch_plan_id)
    add(OperationEvent.DISPATCH_PLAN_CREATED, dispatch_plan_id=plan_id)
    stores = dict(changed_store_loads)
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
        if assignment.store_id in stores:
            add(
                OperationEvent.STORE_LOAD_UPDATED,
                store_id=store_id,
                dispatch_plan_id=plan_id,
                current_load=stores.pop(assignment.store_id),
            )
            add(OperationEvent.STORE_INVENTORY_UPDATED, store_id=store_id, dispatch_plan_id=plan_id)
        for order_id in assignment.order_ids:
            add(
                OperationEvent.ORDER_STATUS_UPDATED,
                order_id=str(order_id),
                status=OrderStatus.ASSIGNED,
            )
            add(OperationEvent.ORDER_ETA_UPDATED, order_id=str(order_id))
    queue_operation_events(session, messages)
