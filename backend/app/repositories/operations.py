from dataclasses import dataclass
from datetime import datetime, timedelta

from sqlalchemy import and_, func, or_, select
from sqlalchemy.orm import Session, selectinload
from sqlalchemy.sql.elements import ColumnElement

from app.domain.enums import OrderStatus, RiderStatus, SlaState, StoreStatus
from app.domain.state_machine import ACTIVE_STATUSES
from app.models import EtaPrediction, Order, Rider, RoutePlan, RouteStop, Store
from app.repositories.orders import active_eta_seconds, latest_eta_id
from app.repositories.sla import sla_clause

BUSY_RIDER_STATUSES = (RiderStatus.ASSIGNED, RiderStatus.ON_DELIVERY)


@dataclass(frozen=True)
class Viewport:
    south: float
    west: float
    north: float
    east: float

    def contains(self, latitude, longitude) -> ColumnElement[bool]:
        if self.west <= self.east:
            longitude_matches = longitude.between(self.west, self.east)
        else:
            longitude_matches = or_(longitude >= self.west, longitude <= self.east)
        return and_(latitude.between(self.south, self.north), longitude_matches)


def dashboard_counts(session: Session, now: datetime, warning_seconds: int):
    active = Order.status.in_(ACTIVE_STATUSES)
    eta_id = latest_eta_id()
    orders = session.execute(
        select(
            func.count().filter(active).label("active_order_count"),
            func.count()
            .filter(active, Order.assigned_rider_id.is_(None))
            .label("pending_order_count"),
            func.avg(active_eta_seconds(now))
            .filter(active, EtaPrediction.id.is_not(None))
            .label("average_eta_seconds"),
            func.count()
            .filter(active, sla_clause(SlaState.BREACHED, now, warning_seconds))
            .label("delayed_order_count"),
            func.count()
            .filter(sla_clause(SlaState.AT_RISK, now, warning_seconds))
            .label("sla_at_risk_order_count"),
            func.count()
            .filter(active, sla_clause(SlaState.WITHIN_SLA, now, warning_seconds))
            .label("sla_within_order_count"),
            func.count()
            .filter(Order.placed_at.between(now - timedelta(hours=1), now))
            .label("orders_per_hour"),
            func.bool_or(Order.is_simulated).label("is_simulated"),
        )
        .select_from(Order)
        .outerjoin(EtaPrediction, EtaPrediction.id == eta_id)
    ).one()
    riders = session.execute(
        select(
            func.count()
            .filter(Rider.status == RiderStatus.AVAILABLE)
            .label("available_rider_count"),
            func.count().filter(Rider.status.in_(BUSY_RIDER_STATUSES)).label("busy_rider_count"),
            func.count().filter(Rider.status == RiderStatus.OFFLINE).label("offline_rider_count"),
            func.count().filter(Rider.status != RiderStatus.OFFLINE).label("online_rider_count"),
            func.bool_or(Rider.is_simulated).label("is_simulated"),
        )
    ).one()
    stores = session.execute(
        select(
            func.count().filter(Store.status == StoreStatus.OPEN).label("open_store_count"),
            func.count().filter(Store.status == StoreStatus.BUSY).label("busy_store_count"),
            func.bool_or(Store.is_simulated).label("is_simulated"),
        )
    ).one()
    return orders, riders, stores


def dashboard_trend(session: Session, start: datetime, end: datetime, unit: str):
    bucket = func.date_trunc(unit, Order.placed_at, "UTC")
    return session.execute(
        select(
            bucket.label("bucket_at"),
            func.count().label("order_count"),
            func.count()
            .filter(
                Order.status == OrderStatus.DELIVERED,
                Order.delivered_at <= Order.sla_deadline_at,
            )
            .label("within_sla_order_count"),
            func.bool_or(Order.is_simulated).label("is_simulated"),
        )
        .where(Order.placed_at.between(start, end))
        .group_by(bucket)
        .order_by(bucket)
    ).all()


def map_stores(session: Session, viewport: Viewport | None) -> list[Store]:
    query = select(Store).order_by(Store.store_code)
    if viewport is not None:
        query = query.where(viewport.contains(Store.latitude, Store.longitude))
    return list(session.scalars(query))


def map_riders(session: Session, viewport: Viewport | None) -> list[Rider]:
    query = select(Rider).order_by(Rider.rider_code)
    if viewport is not None:
        query = query.where(viewport.contains(Rider.latitude, Rider.longitude))
    return list(session.scalars(query))


def map_routes(session: Session, viewport: Viewport | None) -> list[RoutePlan]:
    active_route = (
        select(Order.id)
        .where(Order.route_plan_id == RoutePlan.id, Order.status.in_(ACTIVE_STATUSES))
        .exists()
    )
    query = (
        select(RoutePlan)
        .where(active_route)
        .options(selectinload(RoutePlan.stops), selectinload(RoutePlan.rider))
        .order_by(RoutePlan.created_at.desc(), RoutePlan.id)
    )
    if viewport is not None:
        visible_stop = (
            select(RouteStop.id)
            .where(
                RouteStop.route_plan_id == RoutePlan.id,
                viewport.contains(RouteStop.latitude, RouteStop.longitude),
            )
            .exists()
        )
        query = query.where(visible_stop)
    return list(session.scalars(query))
