from datetime import datetime
from uuid import UUID

from sqlalchemy import case, or_, select
from sqlalchemy.orm import Session, sessionmaker

from app.domain.enums import OperationEvent, SlaState
from app.domain.state_machine import ACTIVE_STATUSES
from app.models import EtaPrediction, Order
from app.models.base import utc_now
from app.repositories.orders import latest_eta_id
from app.repositories.sla import sla_clause

from .events import operation, queue_operation_events

WarningStates = dict[UUID, tuple[datetime, SlaState]]


def publish_sla_changes(
    factory: sessionmaker[Session], warning_seconds: int, previous: WarningStates
) -> WarningStates:
    now = utc_now()
    breached = sla_clause(SlaState.BREACHED, now, warning_seconds)
    at_risk = sla_clause(SlaState.AT_RISK, now, warning_seconds)
    query = (
        select(
            Order.id,
            Order.sla_deadline_at,
            case((breached, SlaState.BREACHED.value), else_=SlaState.AT_RISK.value),
        )
        .select_from(Order)
        .outerjoin(EtaPrediction, EtaPrediction.id == latest_eta_id())
        .where(Order.status.in_(ACTIVE_STATUSES), or_(breached, at_risk))
        .order_by(Order.sla_deadline_at, Order.id)
    )
    with factory.begin() as session:
        current = {
            order_id: (deadline, SlaState(state))
            for order_id, deadline, state in session.execute(query)
        }
        queue_operation_events(
            session,
            [
                operation(
                    OperationEvent.SLA_WARNING,
                    order_id=order_id,
                    sla_state=state,
                    sla_deadline_at=deadline,
                )
                for order_id, (deadline, state) in current.items()
                if previous.get(order_id) != (deadline, state)
            ],
        )
    return current
