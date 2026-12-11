from datetime import datetime, timedelta

from sqlalchemy import and_, or_
from sqlalchemy.sql.elements import ColumnElement

from app.domain.enums import OrderStatus, SlaState
from app.domain.state_machine import ACTIVE_STATUSES
from app.models import EtaPrediction, Order
from app.schemas.orders import Order as OrderResponse


def sla_clause(state: SlaState, now: datetime, warning_seconds: int) -> ColumnElement[bool]:
    active = Order.status.in_(ACTIVE_STATUSES)
    delivered = Order.status == OrderStatus.DELIVERED
    late_forecast = EtaPrediction.predicted_eta_at > Order.sla_deadline_at
    warning_boundary = now + timedelta(seconds=warning_seconds)
    if state == SlaState.BREACHED:
        return or_(
            and_(active, Order.sla_deadline_at < now),
            and_(delivered, Order.delivered_at > Order.sla_deadline_at),
        )
    if state == SlaState.AT_RISK:
        return and_(
            active,
            Order.sla_deadline_at >= now,
            or_(Order.sla_deadline_at <= warning_boundary, late_forecast),
        )
    return or_(
        and_(delivered, Order.delivered_at <= Order.sla_deadline_at),
        and_(
            active,
            Order.sla_deadline_at > warning_boundary,
            or_(EtaPrediction.id.is_(None), ~late_forecast),
        ),
    )


def order_sla_state(order: OrderResponse, now: datetime, warning_seconds: int) -> SlaState | None:
    if order.delivered_at is not None:
        return (
            SlaState.BREACHED
            if order.delivered_at > order.sla_deadline_at
            else SlaState.WITHIN_SLA
        )
    if order.status not in ACTIVE_STATUSES:
        return None
    if order.sla_deadline_at < now:
        return SlaState.BREACHED
    if order.sla_deadline_at <= now + timedelta(seconds=warning_seconds) or (
        order.predicted_eta_at is not None and order.predicted_eta_at > order.sla_deadline_at
    ):
        return SlaState.AT_RISK
    return SlaState.WITHIN_SLA
