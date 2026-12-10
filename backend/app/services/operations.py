from datetime import timedelta
from typing import Literal

from sqlalchemy.orm import Session

from app.core.config import Settings
from app.domain.enums import DataMode
from app.domain.state_machine import ACTIVE_STATUSES
from app.models import Order
from app.models.base import utc_now
from app.optimization.geo_grid import GeoGridIndex
from app.optimization.geo_utils import project, unproject
from app.repositories import operations, orders
from app.repositories.operations import Viewport
from app.schemas.common import Coordinate
from app.schemas.dispatch import RoutePlan
from app.schemas.fleet import Rider, Store
from app.schemas.operations import (
    DashboardSummaryResponse,
    DashboardTrendPoint,
    DashboardTrendResponse,
    MapGeoGridCell,
    MapOperationsResponse,
)
from app.schemas.orders import Order as OrderResponse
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
        busy_store_count=store_counts.busy_store_count,
        pending_order_count=order_counts.pending_order_count,
        average_eta_seconds=order_counts.average_eta_seconds,
        delayed_order_count=order_counts.delayed_order_count,
        sla_at_risk_order_count=order_counts.sla_at_risk_order_count,
        sla_within_order_count=order_counts.sla_within_order_count,
        orders_per_hour=order_counts.orders_per_hour,
        rider_utilization_percent=(
            100 * rider_counts.busy_rider_count / rider_counts.online_rider_count
            if rider_counts.online_rider_count
            else None
        ),
        last_updated_at=now,
        data_mode=DataMode.SIMULATION if simulated else DataMode.LIVE,
    )


def dashboard_trend(session: Session, window: Literal["6h", "24h", "7d"]) -> DashboardTrendResponse:
    now = utc_now()
    bucket_end = now.replace(minute=0, second=0, microsecond=0)
    if window == "7d":
        bucket_end = bucket_end.replace(hour=0)
        unit, step, count = "day", timedelta(days=1), 7
    else:
        unit, step, count = "hour", timedelta(hours=1), 6 if window == "6h" else 24
    start = bucket_end - (count - 1) * step
    rows = operations.dashboard_trend(session, start, now, unit)
    totals = {row.bucket_at: (row.order_count, row.within_sla_order_count) for row in rows}
    points = []
    for index in range(count):
        bucket_at = start + index * step
        order_count, within_sla_order_count = totals.get(bucket_at, (0, 0))
        points.append(
            DashboardTrendPoint(
                bucket_at=bucket_at,
                order_count=order_count,
                within_sla_order_count=within_sla_order_count,
            )
        )
    return DashboardTrendResponse(
        points=points,
        last_updated_at=now,
        data_mode=DataMode.SIMULATION if any(row.is_simulated for row in rows) else DataMode.LIVE,
    )


def occupied_cells(
    stores: list[Store], riders: list[Rider], active_orders: list[OrderResponse], size: int
) -> list[MapGeoGridCell]:
    grid = GeoGridIndex(size)
    southwest_limit = project(Coordinate(latitude=-90, longitude=-180))
    northeast_limit = project(Coordinate(latitude=90, longitude=180))
    cells: dict[tuple[int, int], MapGeoGridCell] = {}
    for kind, members in (
        ("store_ids", [(store.id, store.location) for store in stores]),
        ("rider_ids", [(rider.id, rider.current_location) for rider in riders]),
        ("order_ids", [(order.id, order.customer_location) for order in active_orders]),
    ):
        for entity_id, location in members:
            cell = grid.cell_at(location)
            if cell not in cells:
                x, y = cell
                southwest = unproject(
                    max(x * size, southwest_limit[0]), max(y * size, southwest_limit[1])
                )
                northeast = unproject(
                    min((x + 1) * size, northeast_limit[0]),
                    min((y + 1) * size, northeast_limit[1]),
                )
                cells[cell] = MapGeoGridCell(
                    **grid.reference(cell).model_dump(),
                    center_latitude=(southwest.latitude + northeast.latitude) / 2,
                    center_longitude=(southwest.longitude + northeast.longitude) / 2,
                    southwest=southwest,
                    northeast=northeast,
                    cell_size_meters=size,
                    store_ids=[],
                    rider_ids=[],
                    order_ids=[],
                )
            getattr(cells[cell], kind).append(entity_id)
    return [cells[cell] for cell in sorted(cells)]


def map_snapshot(
    session: Session, viewport: Viewport | None, cell_size_meters: int
) -> MapOperationsResponse:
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
    store_rows = [Store.model_validate(store, from_attributes=True) for store in stores]
    rider_rows = [Rider.model_validate(rider, from_attributes=True) for rider in riders]
    order_rows = [order_response(order, eta) for order, eta in active_orders]
    return MapOperationsResponse(
        stores=store_rows,
        riders=rider_rows,
        orders=order_rows,
        routes=[RoutePlan.model_validate(route, from_attributes=True) for route in routes],
        geo_grid_cells=occupied_cells(store_rows, rider_rows, order_rows, cell_size_meters),
        last_updated_at=utc_now(),
        data_mode=DataMode.SIMULATION if simulated else DataMode.LIVE,
    )
