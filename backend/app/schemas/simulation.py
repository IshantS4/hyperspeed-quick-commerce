from typing import Self
from uuid import UUID

from pydantic import Field, NonNegativeFloat, NonNegativeInt, PositiveInt, model_validator

from app.domain.enums import (
    BaselinePolicy,
    DispatchMode,
    DisruptionType,
    RoutingMode,
    SimulationRunStatus,
)
from app.schemas.common import ContractModel, NonEmptyString, Percent, UtcTimestamp


class SimulationCreateRequest(ContractModel):
    name: NonEmptyString
    random_seed: NonNegativeInt | None = None
    store_count: PositiveInt | None = None
    rider_count: PositiveInt | None = None
    orders_per_day: PositiveInt | None = None
    sku_count: PositiveInt | None = None
    scenario_duration_hours: PositiveInt | None = None
    baseline_policy: BaselinePolicy = BaselinePolicy.NEAREST_STORE_FIRST_AVAILABLE_RIDER
    include_demand_surge: bool = True
    include_rain_disruption: bool = True
    include_rider_shortage: bool = False
    include_store_stock_out: bool = True


class DisruptionRequest(ContractModel):
    disruption_type: DisruptionType
    duration_seconds: PositiveInt | None = None
    multiplier: NonNegativeFloat | None = None
    affected_entity_ids: list[UUID] = Field(default_factory=list)
    sku_ids: list[str] = Field(default_factory=list)
    cell_ids: list[str] = Field(default_factory=list)


class DisruptionEvent(DisruptionRequest):
    id: UUID
    run_id: UUID
    occurred_at: UtcTimestamp
    trigger: str
    action_taken: str


class DemandWindow(ContractModel):
    starts_at_seconds: NonNegativeInt
    ends_at_seconds: PositiveInt
    demand_multiplier: NonNegativeFloat

    @model_validator(mode="after")
    def validate_window(self) -> Self:
        if self.ends_at_seconds <= self.starts_at_seconds:
            raise ValueError("ends_at_seconds must be after starts_at_seconds")
        return self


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


class SimulationScenario(ContractModel):
    scenario_id: UUID
    config_version: str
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
    disruptions: list[DisruptionRequest]
    baseline_policy: BaselinePolicy
    optimization_config: OptimizationConfigSnapshot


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


class SimulationRun(ContractModel):
    id: UUID
    scenario: SimulationScenario
    status: SimulationRunStatus
    mode: DispatchMode
    algorithm_version: str
    routing_mode: RoutingMode | None
    created_at: UtcTimestamp
    started_at: UtcTimestamp | None
    ended_at: UtcTimestamp | None
    progress_percent: Percent
    kpi_summary: KpiSnapshot | None


class AnalyticsComparisonResponse(ContractModel):
    baseline_run_id: UUID
    optimized_run_id: UUID
    baseline: KpiSnapshot
    optimized: KpiSnapshot
    delta_percent: dict[str, float | None]
