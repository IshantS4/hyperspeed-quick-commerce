from typing import Annotated, Literal, Self
from uuid import UUID

from pydantic import (
    Field,
    NonNegativeFloat,
    NonNegativeInt,
    PositiveInt,
    computed_field,
    model_validator,
)

from app.domain.enums import (
    BaselinePolicy,
    DispatchMode,
    DisruptionType,
    OrderStatus,
    RoutingMode,
    SimulationRunStatus,
)
from app.schemas.common import (
    ContractModel,
    Coordinate,
    DecisionReason,
    PaginationEnvelope,
    Percent,
    UtcTimestamp,
)
from app.schemas.dispatch import RoutePlan
from app.schemas.orders import EtaPrediction, Order

MAX_RAIN_MULTIPLIER = 3.0


class DisruptionRequest(ContractModel):
    disruption_type: DisruptionType
    duration_seconds: Annotated[int, Field(gt=0, le=86_400)] | None = None
    multiplier: NonNegativeFloat | None = None
    affected_entity_ids: list[UUID] = Field(default_factory=list, max_length=1000)
    sku_ids: list[str] = Field(default_factory=list, max_length=500)
    cell_ids: list[str] = Field(default_factory=list, max_length=1000)

    @model_validator(mode="after")
    def validate_scope(self) -> Self:
        kind = self.disruption_type
        limits = {
            DisruptionType.DEMAND_SURGE: (1, 5),
            DisruptionType.RAIN: (1, MAX_RAIN_MULTIPLIER),
            DisruptionType.RIDER_SHORTAGE: (0, 1),
            DisruptionType.STORE_STOCK_OUT: (0, 1),
        }
        low, high = limits[kind]
        if self.multiplier is not None and not low <= self.multiplier <= high:
            raise ValueError(f"multiplier must be between {low} and {high}")
        if self.affected_entity_ids and kind in (DisruptionType.DEMAND_SURGE, DisruptionType.RAIN):
            raise ValueError("Use cell_ids to scope demand or rain")
        if self.sku_ids and kind != DisruptionType.STORE_STOCK_OUT:
            raise ValueError("sku_ids apply to store_stock_out")
        if self.cell_ids and kind in (
            DisruptionType.RIDER_SHORTAGE,
            DisruptionType.STORE_STOCK_OUT,
        ):
            raise ValueError("Use affected_entity_ids to scope rider or store disruptions")
        return self


class ScheduledDisruption(DisruptionRequest):
    starts_at_seconds: NonNegativeInt


class DisruptionAdaptation(ContractModel):
    occurred_at: UtcTimestamp
    action_taken: str
    affected_order_ids: list[UUID] = Field(default_factory=list)
    affected_route_plan_ids: list[UUID] = Field(default_factory=list)
    affected_entity_ids: list[UUID] = Field(default_factory=list)
    affected_order_count: NonNegativeInt = 0


class DisruptionEvent(DisruptionRequest):
    id: UUID
    run_id: UUID
    occurred_at: UtcTimestamp
    trigger: str
    action_taken: str
    starts_at_seconds: NonNegativeInt
    adaptations: list[DisruptionAdaptation]


class DemandWindow(ContractModel):
    starts_at_seconds: NonNegativeInt
    ends_at_seconds: PositiveInt
    demand_multiplier: Annotated[float, Field(ge=0, le=10)]

    @model_validator(mode="after")
    def validate_window(self) -> Self:
        if self.ends_at_seconds <= self.starts_at_seconds:
            raise ValueError("ends_at_seconds must be after starts_at_seconds")
        return self


SimulationPreset = Literal["default", "simulation_2"]


class SimulationCreateRequest(ContractModel):
    preset: SimulationPreset = "default"

    name: Annotated[str, Field(min_length=1, max_length=200)] = "Bengaluru Peak Hour — Demo"
    random_seed: Annotated[int, Field(ge=0, le=2**63 - 1)] | None = None
    store_count: Annotated[int, Field(gt=0, le=64)] | None = None
    rider_count: Annotated[int, Field(gt=0, le=1000)] | None = None
    orders_per_day: Annotated[int, Field(gt=0, le=50_000)] | None = None
    sku_count: Annotated[int, Field(gt=0, le=500)] | None = None
    scenario_duration_hours: Annotated[int, Field(gt=0, le=24)] | None = None
    baseline_policy: BaselinePolicy = BaselinePolicy.NEAREST_STORE_FIRST_AVAILABLE_RIDER
    include_demand_surge: bool = True
    include_rain_disruption: bool = True
    include_rider_shortage: bool = False
    include_store_stock_out: bool = True
    demand_profile: list[DemandWindow] | None = Field(default=None, max_length=24)
    scheduled_disruptions: list[ScheduledDisruption] | None = Field(default=None, max_length=32)
    simulation_seconds_per_wall_second: Annotated[float, Field(ge=1, le=86_400)] | None = None


class OptimizationConfigSnapshot(ContractModel):
    optimization_config_version: str
    geo_grid_cell_size_meters: PositiveInt
    reoptimization_interval_seconds: PositiveInt
    solver_timeout_seconds: NonNegativeFloat
    store_travel_time_weight: NonNegativeFloat
    store_load_weight: NonNegativeFloat
    store_sla_risk_weight: NonNegativeFloat
    store_stock_coverage_weight: NonNegativeFloat
    order_sla_seconds: PositiveInt
    default_store_load_capacity: PositiveInt
    default_rider_max_order_capacity: PositiveInt
    rider_max_workload_seconds: PositiveInt
    rider_max_work_before_break_seconds: PositiveInt
    rider_break_duration_seconds: PositiveInt
    max_batch_order_count: PositiveInt
    max_batch_distance_meters: PositiveInt
    max_batch_duration_seconds: PositiveInt
    geo_grid_max_search_rings: PositiveInt
    geo_grid_candidate_limit: PositiveInt
    rider_max_shift_seconds: PositiveInt
    max_batch_dropoff_separation_meters: PositiveInt
    dispatch_picking_seconds: PositiveInt
    dispatch_dropoff_service_seconds: PositiveInt
    routing_rain_multiplier: Annotated[float, Field(ge=1)]
    local_road_spacing_meters: PositiveInt
    local_road_radius_meters: PositiveInt
    simulated_road_detour_ratio: Annotated[float, Field(gt=1)]
    simulated_speed_meters_per_second: Annotated[float, Field(gt=0)]
    simulation_distance_cost_inr_per_km: NonNegativeFloat
    simulation_rider_cost_inr_per_hour: NonNegativeFloat


class SimulationStore(ContractModel):
    store_id: UUID
    location: Coordinate
    inventory: dict[str, NonNegativeInt]
    load_capacity: PositiveInt


class SimulationRider(ContractModel):
    rider_id: UUID
    location: Coordinate
    shift_starts_at_seconds: NonNegativeInt
    max_order_capacity: PositiveInt


class SimulationScenario(ContractModel):
    preset: SimulationPreset = "default"

    scenario_id: UUID
    config_version: str
    algorithm_version: str
    name: str
    description: str
    random_seed: NonNegativeInt
    simulation_day_seconds: PositiveInt
    store_count: PositiveInt
    rider_count: PositiveInt
    orders_per_day: PositiveInt
    sku_count: PositiveInt
    demand_profile: list[DemandWindow]
    road_network_source: str
    travel_time_profile: str
    disruptions: list[ScheduledDisruption]
    baseline_policy: BaselinePolicy
    optimization_config: OptimizationConfigSnapshot
    simulation_seconds_per_wall_second: Annotated[float, Field(ge=1)] | None
    stores: list[SimulationStore]
    riders: list[SimulationRider]


class KpiSnapshot(ContractModel):
    recorded_at: UtcTimestamp
    delivered_order_count: NonNegativeInt
    delayed_order_count: NonNegativeInt
    undelivered_order_count: NonNegativeInt
    outstanding_sla_breach_order_count: NonNegativeInt
    average_delivery_time_seconds: NonNegativeFloat | None
    on_time_delivery_percent: Percent | None
    total_distance_meters: NonNegativeFloat
    cost_per_order_inr: NonNegativeFloat | None
    orders_per_rider_hour: NonNegativeFloat | None
    rider_utilization_percent: Percent | None
    eta_mae_seconds: NonNegativeFloat | None
    decision_latency_p50_seconds: NonNegativeFloat | None
    decision_latency_p95_seconds: NonNegativeFloat | None
    decision_latency_max_seconds: NonNegativeFloat | None
    decision_latency_total_seconds: NonNegativeFloat | None = None
    decision_latency_per_order_p50_seconds: NonNegativeFloat | None = None
    decision_latency_per_order_p95_seconds: NonNegativeFloat | None = None
    decision_latency_per_order_max_seconds: NonNegativeFloat | None = None
    decision_latency_per_order_seconds: NonNegativeFloat | None = None

    @computed_field
    @property
    def average_delivery_time_minutes(self) -> float | None:
        value = self.average_delivery_time_seconds
        return value / 60 if value is not None else None

    @computed_field
    @property
    def eta_mae_minutes(self) -> float | None:
        value = self.eta_mae_seconds
        return value / 60 if value is not None else None

    @computed_field
    @property
    def total_distance_km(self) -> float:
        return self.total_distance_meters / 1000


class SimulationDispatch(ContractModel):
    route: RoutePlan
    eta_predictions: list[EtaPrediction]
    decision_reasons: list[DecisionReason]


class SimulationLiveMetrics(ContractModel):
    active_order_count: NonNegativeInt
    pending_order_count: NonNegativeInt
    busy_rider_count: NonNegativeInt
    available_rider_count: NonNegativeInt
    on_break_rider_count: NonNegativeInt
    offline_rider_count: NonNegativeInt
    rider_utilization_percent: Percent | None
    delivered_order_count: NonNegativeInt
    delayed_order_count: NonNegativeInt
    average_delivery_time_seconds: NonNegativeFloat | None
    on_time_delivery_percent: Percent | None


DispatchAlertReason = Literal[
    "insufficient_stock", "store_capacity", "rider_capacity", "store_unavailable"
]


class SimulationStockShortfall(ContractModel):
    sku_id: str
    product_name: str
    requested_quantity: PositiveInt
    available_quantity: NonNegativeInt
    is_carried: bool


class SimulationDispatchAlert(ContractModel):
    id: UUID
    kind: Literal["order_reassigned", "rider_overload", "stock_out"]
    reason: DispatchAlertReason
    message: str
    store_id: UUID
    order_id: UUID | None = None
    assigned_store_id: UUID | None = None
    occurred_at: UtcTimestamp
    store_name: str | None = None
    order_code: str | None = None
    assigned_store_name: str | None = None
    sku_id: str | None = None
    product_name: str | None = None
    stock_shortfalls: list[SimulationStockShortfall] = Field(default_factory=list)
    riders_at_capacity: list[str] = Field(default_factory=list)


class SimulationOrdersResponse(PaginationEnvelope[Order]):
    simulation_time: UtcTimestamp
    dispatch_alerts: list[SimulationDispatchAlert] = Field(default_factory=list)
    sku_names: dict[str, str] = Field(default_factory=dict)
    rider_names: dict[UUID, str] = Field(default_factory=dict)


class SimulationRun(ContractModel):
    id: UUID
    scenario: SimulationScenario | None
    status: SimulationRunStatus
    mode: DispatchMode
    algorithm_version: str
    routing_mode: RoutingMode | None
    created_at: UtcTimestamp
    started_at: UtcTimestamp | None
    ended_at: UtcTimestamp | None
    progress_percent: Percent
    kpi_summary: KpiSnapshot | None
    live_metrics: SimulationLiveMetrics | None = None
    elapsed_seconds: NonNegativeInt = 0
    disruptions: list[DisruptionEvent] = Field(default_factory=list)
    dispatch_sample: SimulationDispatch | None = None


class SimulationActivityBucket(ContractModel):
    starts_at_seconds: NonNegativeInt
    ends_at_seconds: PositiveInt
    placed_order_count: NonNegativeInt = 0
    delivered_order_count: NonNegativeInt = 0
    average_delivery_time_seconds: NonNegativeFloat | None = None
    gross_sales_inr: NonNegativeFloat | None = None


class SimulationStoreMetrics(ContractModel):
    store_id: UUID
    name: str
    active_order_count: NonNegativeInt = 0
    delivered_order_count: NonNegativeInt = 0
    on_time_delivery_percent: Percent | None = None
    average_delivery_time_seconds: NonNegativeFloat | None = None
    gross_sales_inr: NonNegativeFloat | None = None
    current_load: NonNegativeInt
    load_capacity: PositiveInt
    stock_out_sku_count: NonNegativeInt
    reassigned_in_count: NonNegativeInt = 0
    reassigned_out_count: NonNegativeInt = 0
    rider_overload_count: NonNegativeInt = 0


class SimulationDemandCell(ContractModel):
    cell_id: str
    location: Coordinate
    order_count: PositiveInt


class SimulationRunActivity(ContractModel):
    elapsed_seconds: NonNegativeInt
    order_counts: dict[OrderStatus, NonNegativeInt]
    delivered_unit_count: NonNegativeInt
    reassigned_delivered_order_count: NonNegativeInt = 0
    gross_sales_inr: NonNegativeFloat | None
    average_order_value_inr: NonNegativeFloat | None
    buckets: list[SimulationActivityBucket]
    stores: list[SimulationStoreMetrics]
    demand_cells: list[SimulationDemandCell] | None = None
    final_store_inventory: dict[UUID, dict[str, NonNegativeInt]] | None = None


class SimulationAnalyticsResponse(ContractModel):
    run: SimulationRun
    activity: SimulationRunActivity | None


class MatchedDeliveryMetrics(ContractModel):
    average_delivery_time_minutes: NonNegativeFloat | None
    on_time_delivery_percent: Percent | None
    eta_mae_minutes: NonNegativeFloat | None


class MatchedDeliveryComparison(ContractModel):
    delivered_order_count: NonNegativeInt
    eta_order_count: NonNegativeInt
    baseline: MatchedDeliveryMetrics
    optimized: MatchedDeliveryMetrics
    delta_percent: dict[str, float | None]


class AnalyticsComparisonResponse(ContractModel):
    baseline_run_id: UUID
    optimized_run_id: UUID
    baseline: KpiSnapshot
    optimized: KpiSnapshot
    delta_percent: dict[str, float | None]
    matched_deliveries: MatchedDeliveryComparison | None = None
