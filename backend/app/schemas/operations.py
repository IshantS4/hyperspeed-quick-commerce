from pydantic import NonNegativeFloat, NonNegativeInt

from app.domain.enums import DataMode, DependencyStatus, HealthStatus, OperationEvent
from app.schemas.common import ContractModel, GeoGridCell, Percent, UtcTimestamp
from app.schemas.dispatch import RoutePlan
from app.schemas.fleet import Rider, Store
from app.schemas.orders import Order


class DependencyHealth(ContractModel):
    postgres: DependencyStatus
    redis: DependencyStatus
    osrm: DependencyStatus


class HealthResponse(ContractModel):
    status: HealthStatus
    ready: bool
    dependencies: DependencyHealth


class DashboardSummaryResponse(ContractModel):
    active_order_count: NonNegativeInt
    available_rider_count: NonNegativeInt
    busy_rider_count: NonNegativeInt
    offline_rider_count: NonNegativeInt
    open_store_count: NonNegativeInt
    average_eta_seconds: NonNegativeFloat | None
    delayed_order_count: NonNegativeInt
    sla_at_risk_order_count: NonNegativeInt
    orders_per_hour: NonNegativeFloat
    rider_utilization_percent: Percent | None
    last_updated_at: UtcTimestamp
    data_mode: DataMode


class MapOperationsResponse(ContractModel):
    stores: list[Store]
    riders: list[Rider]
    orders: list[Order]
    routes: list[RoutePlan]
    geo_grid_cells: list[GeoGridCell]
    last_updated_at: UtcTimestamp
    data_mode: DataMode


class OperationsEvent(ContractModel):
    event: OperationEvent
    occurred_at: UtcTimestamp
    sequence: NonNegativeInt
    data: dict[str, object]
