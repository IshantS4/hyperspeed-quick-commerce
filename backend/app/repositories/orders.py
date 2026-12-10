from datetime import datetime
from uuid import UUID

from sqlalchemy import func, select
from sqlalchemy.orm import Session, aliased, selectinload
from sqlalchemy.sql.elements import ColumnElement

from app.models import EtaPrediction, Order


def latest_eta_id():
    candidate = aliased(EtaPrediction)
    return (
        select(candidate.id)
        .where(candidate.order_id == Order.id)
        .order_by(candidate.calculated_at.desc(), candidate.id.desc())
        .limit(1)
        .correlate(Order)
        .scalar_subquery()
    )


def orders_with_eta():
    return select(Order, EtaPrediction).outerjoin(
        EtaPrediction, EtaPrediction.id == latest_eta_id()
    )


def list_orders(
    session: Session,
    filters: list[ColumnElement[bool]],
    offset: int,
    limit: int | None,
) -> tuple[int, list[tuple[Order, EtaPrediction | None]]]:
    query = orders_with_eta().where(*filters)
    total = session.scalar(query.with_only_columns(func.count(Order.id))) or 0
    if offset >= total:
        return total, []
    rows = session.execute(
        query.options(selectinload(Order.items))
        .order_by(Order.placed_at.desc(), Order.id.desc())
        .offset(offset)
        .limit(limit)
    )
    return total, [(order, eta) for order, eta in rows]


def get_order(session: Session, order_id: UUID) -> tuple[Order, EtaPrediction | None] | None:
    row = session.execute(
        orders_with_eta().where(Order.id == order_id).options(selectinload(Order.items))
    ).one_or_none()
    return (row[0], row[1]) if row is not None else None


def lock_order(session: Session, order_id: UUID) -> Order | None:
    return session.get(
        Order,
        order_id,
        with_for_update=True,
        populate_existing=True,
        options=[selectinload(Order.items)],
    )


def active_eta_seconds(now: datetime):
    return func.greatest(0, func.extract("epoch", EtaPrediction.predicted_eta_at - now))
