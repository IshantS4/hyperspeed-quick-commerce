from sqlalchemy.orm import Session

from app.core.config import Settings
from app.domain.enums import DataMode
from app.domain.state_machine import ACTIVE_STATUSES
from app.models import Order
from app.models.base import utc_now
from app.repositories import operations, orders
from app.repositories.operations import Viewport
from app.schemas.dispatch import RoutePlan
from app.schemas.fleet import Rider, Store
from app.schemas.operations import DashboardSummaryResponse, MapOperationsResponse
from app.services.orders import order_response


def dashboard_summary(session: Session, settings: Settings) -> DashboardSummaryResponse:
    now = utc_now()
    order_counts, rider_counts, store_counts = operations.dashboard_counts(
        session, now, settings.sla_at_risk_window_seconds
    )
    simulated = any(
        (order_counts.is_simulated, rider_counts.is_simulated, store_counts.is_simulated)
    )
    return DashboardSummaryResponse(
        active_order_count=order_counts.active_order_count,
        available_rider_count=rider_counts.available_rider_count,
        busy_rider_count=rider_counts.busy_rider_count,
        offline_rider_count=rider_counts.offline_rider_count,
        open_store_count=store_counts.open_store_count,
        average_eta_seconds=order_counts.average_eta_seconds,
        delayed_order_count=order_counts.delayed_order_count,
        sla_at_risk_order_count=order_counts.sla_at_risk_order_count,
        orders_per_hour=order_counts.orders_per_hour,
        rider_utilization_percent=(
            100 * rider_counts.busy_rider_count / rider_counts.online_rider_count
            if rider_counts.online_rider_count
            else None
        ),
        last_updated_at=now,
        data_mode=DataMode.SIMULATION if simulated else DataMode.LIVE,
    )


def map_snapshot(session: Session, viewport: Viewport | None) -> MapOperationsResponse:
    stores = operations.map_stores(session, viewport)
    riders = operations.map_riders(session, viewport)
    filters = [Order.status.in_(ACTIVE_STATUSES)]
    if viewport is not None:
        filters.append(viewport.contains(Order.latitude, Order.longitude))
    _, active_orders = orders.list_orders(session, filters, 0, None)
    routes = operations.map_routes(session, viewport)
    simulated = (
        any(store.is_simulated for store in stores)
        or any(rider.is_simulated for rider in riders)
        or any(order.is_simulated for order, _ in active_orders)
        or any(route.rider.is_simulated for route in routes)
    )
    return MapOperationsResponse(
        stores=[Store.model_validate(store, from_attributes=True) for store in stores],
        riders=[Rider.model_validate(rider, from_attributes=True) for rider in riders],
        orders=[order_response(order, eta) for order, eta in active_orders],
        routes=[RoutePlan.model_validate(route, from_attributes=True) for route in routes],
        geo_grid_cells=[],
        last_updated_at=utc_now(),
        data_mode=DataMode.SIMULATION if simulated else DataMode.LIVE,
    )
