from uuid import UUID

from pydantic import Field, NonNegativeFloat, NonNegativeInt, PositiveInt

from app.domain.enums import DispatchMode, HealthStatus, RoutingMode, SolverStatus, StopType
from app.schemas.common import (
    ContractModel,
    Coordinate,
    DecisionReason,
    GeoGridReference,
    Percent,
    UnitRatio,
    UtcTimestamp,
)


class DispatchCandidate(ContractModel):
    order_id: UUID
    geo_grid_cell: GeoGridReference
    store_scores: list["StoreScore"]
    rider_assignments: list["RiderAssignment"]


class StoreScore(ContractModel):
    store_id: UUID
    is_eligible: bool
    score: float
    estimated_travel_time_seconds: NonNegativeFloat
    estimated_distance_meters: NonNegativeFloat
    stock_coverage_percent: Percent
    load_ratio_percent: Percent
    sla_risk_score: UnitRatio
    rejection_reasons: list[DecisionReason]
    decision_reasons: list[DecisionReason]


class RiderAssignment(ContractModel):
    rider_id: UUID
    task_id: UUID
    order_ids: list[UUID]
    is_eligible: bool
    estimated_pickup_time_seconds: NonNegativeFloat
    estimated_delivery_time_seconds: NonNegativeFloat
    estimated_distance_meters: NonNegativeFloat
    capacity_after_assignment: NonNegativeInt
    decision_reasons: list[DecisionReason]


class RouteStop(ContractModel):
    sequence: PositiveInt
    stop_type: StopType
    order_id: UUID
    location: Coordinate
    estimated_arrival_at: UtcTimestamp


class RoutePlan(ContractModel):
    id: UUID
    store_id: UUID
    rider_id: UUID
    order_ids: list[UUID]
    routing_mode: RoutingMode
    stops: list[RouteStop]
    total_distance_meters: NonNegativeFloat
    total_duration_seconds: NonNegativeFloat
    solver_status: SolverStatus
    created_at: UtcTimestamp
    route_geometry: list[Coordinate] | None = None


class OrderBatch(ContractModel):
    id: UUID
    store_id: UUID
    order_ids: list[UUID]
    stops: list[RouteStop]
    estimated_savings_seconds: NonNegativeFloat
    total_distance_meters: NonNegativeFloat
    total_duration_seconds: NonNegativeFloat


class DispatchAssignment(ContractModel):
    order_ids: list[UUID]
    store_id: UUID
    rider_id: UUID
    batch_id: UUID | None
    route_plan_id: UUID
    predicted_eta_at: UtcTimestamp
    estimated_delivery_time_seconds: NonNegativeFloat
    estimated_distance_meters: NonNegativeFloat
    decision_reasons: list[DecisionReason]


class UnassignedOrder(ContractModel):
    order_id: UUID
    decision_reasons: list[DecisionReason]


class DispatchDiagnostics(ContractModel):
    mode: DispatchMode
    optimization_config_version: str
    solver_status: SolverStatus
    solver_duration_seconds: NonNegativeFloat
    fallback_used: bool
    fallback_reason: str | None
    decision_latency_seconds: NonNegativeFloat
    geo_grid_status: HealthStatus


class DispatchPlan(ContractModel):
    dispatch_plan_id: UUID
    created_at: UtcTimestamp
    planning_window_seconds: PositiveInt
    assignments: list[DispatchAssignment]
    unassigned_order_ids: list[UUID]
    unassigned_orders: list[UnassignedOrder]
    is_simulated: bool
    diagnostics: DispatchDiagnostics | None = None


class DispatchOptimizeRequest(ContractModel):
    mode: DispatchMode
    simulation_run_id: UUID | None = None
    planning_window_seconds: PositiveInt | None = Field(
        default=None,
        le=2_147_483_647,
        description="Uses REOPTIMIZATION_INTERVAL_SECONDS when omitted or null.",
    )
    order_ids: list[UUID] = Field(default_factory=list)
