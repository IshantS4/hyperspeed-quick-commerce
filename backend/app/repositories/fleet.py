from uuid import UUID

from sqlalchemy import any_, func, select
from sqlalchemy.orm import Session, selectinload

from app.domain.enums import RiderStatus, StoreStatus
from app.domain.state_machine import ACTIVE_STATUSES
from app.models import DispatchAssignment, Order, Rider, Store


def list_stores(
    session: Session, status: StoreStatus | None, offset: int, limit: int
) -> tuple[int, list[Store]]:
    query = select(Store)
    if status is not None:
        query = query.where(Store.status == status)
    total = session.scalar(query.with_only_columns(func.count(Store.id))) or 0
    if offset >= total:
        return total, []
    return total, list(
        session.scalars(query.order_by(Store.store_code).offset(offset).limit(limit))
    )


def list_riders(
    session: Session, status: RiderStatus | None, offset: int, limit: int
) -> tuple[int, list[Rider]]:
    query = select(Rider)
    if status is not None:
        query = query.where(Rider.status == status)
    total = session.scalar(query.with_only_columns(func.count(Rider.id))) or 0
    if offset >= total:
        return total, []
    return total, list(
        session.scalars(query.order_by(Rider.rider_code).offset(offset).limit(limit))
    )


def get_store(session: Session, store_id: UUID) -> Store | None:
    return session.get(Store, store_id, options=[selectinload(Store.inventory)])


def lock_store(session: Session, store_id: UUID) -> Store | None:
    return session.get(Store, store_id, with_for_update=True, populate_existing=True)


def get_rider(session: Session, rider_id: UUID) -> Rider | None:
    return session.get(Rider, rider_id)


def lock_rider(session: Session, rider_id: UUID) -> Rider | None:
    return session.get(Rider, rider_id, with_for_update=True, populate_existing=True)


def rider_assignments(session: Session, rider_id: UUID) -> list[DispatchAssignment]:
    active_assignment = (
        select(Order.id)
        .where(
            Order.assigned_rider_id == rider_id,
            Order.route_plan_id == DispatchAssignment.route_plan_id,
            Order.id == any_(DispatchAssignment.order_ids),
            Order.status.in_(ACTIVE_STATUSES),
        )
        .exists()
    )
    return list(
        session.scalars(
            select(DispatchAssignment)
            .where(DispatchAssignment.rider_id == rider_id, active_assignment)
            .order_by(DispatchAssignment.predicted_eta_at, DispatchAssignment.id)
        )
    )
