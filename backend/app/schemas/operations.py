from typing import Literal
from uuid import UUID

from pydantic import (
    Field,
    NonNegativeFloat,
    NonNegativeInt,
    PositiveInt,
    ValidationInfo,
    field_validator,
)

from app.domain.enums import (
    DataMode,
    DependencyStatus,
    DisruptionType,
    HealthStatus,
    OperationEvent,
    OrderStatus,
    RiderStatus,
    SimulationRunStatus,
    SlaState,
)
from app.schemas.common import ContractModel, Coordinate, GeoGridCell, Percent, UtcTimestamp
from app.schemas.dispatch import RoutePlan
from app.schemas.fleet import Rider, RiderLocation, Store
from app.schemas.orders import Order
from app.schemas.simulation import SimulationDemandCell, SimulationDispatchAlert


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
    busy_store_count: NonNegativeInt
    pending_order_count: NonNegativeInt
    average_eta_seconds: NonNegativeFloat | None
    delayed_order_count: NonNegativeInt
    sla_at_risk_order_count: NonNegativeInt
    sla_within_order_count: NonNegativeInt
    orders_per_hour: NonNegativeFloat
    rider_utilization_percent: Percent | None
    last_updated_at: UtcTimestamp
    data_mode: DataMode


class DashboardTrendPoint(ContractModel):
    bucket_at: UtcTimestamp
    order_count: NonNegativeInt
    within_sla_order_count: NonNegativeInt


class DashboardTrendResponse(ContractModel):
    points: list[DashboardTrendPoint]
    last_updated_at: UtcTimestamp
    data_mode: DataMode


class MapGeoGridCell(GeoGridCell):
    southwest: Coordinate
    northeast: Coordinate
    cell_size_meters: PositiveInt


class MapOperationsResponse(ContractModel):
    stores: list[Store]
    riders: list[Rider]
    orders: list[Order]
    routes: list[RoutePlan]
    geo_grid_cells: list[MapGeoGridCell]
    last_updated_at: UtcTimestamp
    data_mode: DataMode


class SimulationRiderRoadLeg(ContractModel):
    leg_id: str
    geometry: list[Coordinate]
    progress_percent: Percent


class SimulationServiceArea(ContractModel):
    store_id: UUID
    rings: list[list[Coordinate]]
    order_ids: list[UUID] = Field(default_factory=list)


class SimulationOperationsResponse(MapOperationsResponse):
    run_id: UUID
    elapsed_seconds: NonNegativeInt
    progress_percent: Percent
    rider_road_legs: dict[UUID, SimulationRiderRoadLeg] = Field(default_factory=dict)
    service_areas: list[SimulationServiceArea] = Field(default_factory=list)
    dispatch_alerts: list[SimulationDispatchAlert] = Field(default_factory=list)
    sku_names: dict[str, str] = Field(default_factory=dict)
    store_inventory: dict[UUID, dict[str, NonNegativeInt]] = Field(default_factory=dict)
    initial_store_inventory: dict[UUID, dict[str, NonNegativeInt]] = Field(default_factory=dict)
    demand_cells: list[SimulationDemandCell] = Field(default_factory=list)


class SimulationMapHistory(ContractModel):
    run_id: UUID
    name: str
    status: SimulationRunStatus
    recorded_at: UtcTimestamp
    stores: list[Store]
    service_areas: list[SimulationServiceArea]
    demand_cells: list[SimulationDemandCell]
    placed_order_count: NonNegativeInt


class OrderEventData(ContractModel):
    order_id: UUID


class OrderStatusEventData(OrderEventData):
    status: OrderStatus


class OrderEtaEventData(OrderEventData):
    run_id: UUID | None = None


class StoreEventData(ContractModel):
    store_id: UUID
    dispatch_plan_id: UUID | None = None


class StoreLoadEventData(StoreEventData):
    current_load: NonNegativeInt | None = None


class RiderStatusEventData(ContractModel):
    rider_id: UUID
    status: RiderStatus


class DispatchPlanEventData(ContractModel):
    dispatch_plan_id: UUID


class DispatchAssignmentEventData(DispatchPlanEventData):
    store_id: UUID
    rider_id: UUID
    route_plan_id: UUID


class RouteEventData(ContractModel):
    route_plan_id: UUID
    run_id: UUID | None = None


class SimulationEventData(ContractModel):
    run_id: UUID
    status: SimulationRunStatus


class SimulationProgressEventData(ContractModel):
    run_id: UUID
    progress_percent: Percent
    elapsed_seconds: NonNegativeInt


class DisruptionEventData(ContractModel):
    run_id: UUID
    id: UUID
    disruption_type: DisruptionType
    trigger: Literal["live", "scheduled"]


class SimulationMetricsEventData(ContractModel):
    run_id: UUID
    recorded_at: UtcTimestamp


class SlaWarningEventData(OrderEventData):
    sla_state: Literal[SlaState.AT_RISK, SlaState.BREACHED]
    sla_deadline_at: UtcTimestamp


OPERATIONS_EVENT_DATA: dict[OperationEvent, type[ContractModel]] = {
    OperationEvent.ORDER_CREATED: OrderEventData,
    OperationEvent.ORDER_STATUS_UPDATED: OrderStatusEventData,
    OperationEvent.ORDER_ETA_UPDATED: OrderEtaEventData,
    OperationEvent.STORE_LOAD_UPDATED: StoreLoadEventData,
    OperationEvent.STORE_INVENTORY_UPDATED: StoreEventData,
    OperationEvent.RIDER_LOCATION_UPDATED: RiderLocation,
    OperationEvent.RIDER_STATUS_UPDATED: RiderStatusEventData,
    OperationEvent.DISPATCH_PLAN_CREATED: DispatchPlanEventData,
    OperationEvent.DISPATCH_ASSIGNMENT_UPDATED: DispatchAssignmentEventData,
    OperationEvent.ROUTE_UPDATED: RouteEventData,
    OperationEvent.SIMULATION_STARTED: SimulationEventData,
    OperationEvent.SIMULATION_PROGRESS_UPDATED: SimulationProgressEventData,
    OperationEvent.SIMULATION_DISRUPTION_TRIGGERED: DisruptionEventData,
    OperationEvent.SIMULATION_METRICS_UPDATED: SimulationMetricsEventData,
    OperationEvent.SIMULATION_COMPLETED: SimulationEventData,
    OperationEvent.SLA_WARNING: SlaWarningEventData,
}


class OperationsNotice(ContractModel):
    event: OperationEvent
    occurred_at: UtcTimestamp
    data: dict[str, object]

    @field_validator("data")
    @classmethod
    def canonical_data(cls, data: dict[str, object], info: ValidationInfo) -> dict[str, object]:
        event = info.data.get("event")
        if event is None:
            return data
        return (
            OPERATIONS_EVENT_DATA[event]
            .model_validate(data)
            .model_dump(mode="json", exclude_unset=True)
        )


class OperationsEvent(OperationsNotice):
    sequence: PositiveInt
