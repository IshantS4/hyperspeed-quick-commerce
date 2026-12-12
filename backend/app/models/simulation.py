from decimal import Decimal
from typing import Any
from uuid import UUID

from sqlalchemy import BigInteger, CheckConstraint, ForeignKey, Numeric, String, Uuid, func
from sqlalchemy.dialects.postgresql import ARRAY, JSONB
from sqlalchemy.orm import Mapped, mapped_column

from app.domain.enums import DispatchMode, DisruptionType, RoutingMode, SimulationRunStatus
from app.models.base import Base, PrimaryKey, Timestamp, wire_enum


class SimulationScenario(Base):
    __tablename__ = "simulation_scenarios"

    id: Mapped[PrimaryKey]
    name: Mapped[str]
    description: Mapped[str]
    random_seed: Mapped[int] = mapped_column(BigInteger)
    config_version: Mapped[str]
    algorithm_version: Mapped[str | None]
    config_snapshot: Mapped[dict[str, Any]] = mapped_column(JSONB)
    created_at: Mapped[Timestamp] = mapped_column(server_default=func.now())


class SimulationRun(Base):
    __tablename__ = "simulation_runs"
    __table_args__ = (
        CheckConstraint("progress_percent BETWEEN 0 AND 100", name="progress_range"),
        CheckConstraint("ended_at >= started_at", name="valid_time_range"),
    )

    id: Mapped[PrimaryKey]
    scenario_id: Mapped[UUID] = mapped_column(ForeignKey("simulation_scenarios.id"), index=True)
    scenario_config_snapshot: Mapped[dict[str, Any]] = mapped_column(JSONB)
    status: Mapped[SimulationRunStatus] = mapped_column(wire_enum(SimulationRunStatus), index=True)
    mode: Mapped[DispatchMode] = mapped_column(wire_enum(DispatchMode))
    algorithm_version: Mapped[str]
    random_seed: Mapped[int | None] = mapped_column(BigInteger)
    routing_mode: Mapped[RoutingMode | None] = mapped_column(wire_enum(RoutingMode))
    created_at: Mapped[Timestamp] = mapped_column(server_default=func.now())
    started_at: Mapped[Timestamp | None]
    ended_at: Mapped[Timestamp | None]
    progress_percent: Mapped[float] = mapped_column(default=0.0)
    elapsed_seconds: Mapped[int] = mapped_column(default=0, server_default="0")
    dispatch_sample: Mapped[dict[str, Any] | None] = mapped_column(JSONB)
    delivered_order_outcomes: Mapped[dict[str, Any] | None] = mapped_column(JSONB, deferred=True)
    analytics_summary: Mapped[dict[str, Any] | None] = mapped_column(JSONB, deferred=True)


class KpiSnapshot(Base):
    __tablename__ = "simulation_metrics"

    id: Mapped[PrimaryKey]
    run_id: Mapped[UUID] = mapped_column(
        ForeignKey("simulation_runs.id", ondelete="CASCADE"), index=True
    )
    recorded_at: Mapped[Timestamp] = mapped_column(server_default=func.now())
    delivered_order_count: Mapped[int]
    delayed_order_count: Mapped[int]
    undelivered_order_count: Mapped[int]
    outstanding_sla_breach_order_count: Mapped[int]
    average_delivery_time_seconds: Mapped[float | None]
    on_time_delivery_percent: Mapped[float | None]
    total_distance_meters: Mapped[float]
    cost_per_order_inr: Mapped[Decimal | None] = mapped_column(Numeric(18, 4))
    orders_per_rider_hour: Mapped[float | None]
    rider_utilization_percent: Mapped[float | None]
    eta_mae_seconds: Mapped[float | None]
    decision_latency_p50_seconds: Mapped[float | None]
    decision_latency_p95_seconds: Mapped[float | None]
    decision_latency_max_seconds: Mapped[float | None]
    decision_latency_total_seconds: Mapped[float | None]
    decision_latency_per_order_p50_seconds: Mapped[float | None]
    decision_latency_per_order_p95_seconds: Mapped[float | None]
    decision_latency_per_order_max_seconds: Mapped[float | None]
    decision_latency_per_order_seconds: Mapped[float | None]


class DisruptionEvent(Base):
    __tablename__ = "disruption_events"
    __table_args__ = (
        CheckConstraint("duration_seconds > 0", name="positive_duration"),
        CheckConstraint("multiplier >= 0", name="multiplier_nonnegative"),
    )

    id: Mapped[PrimaryKey]
    run_id: Mapped[UUID] = mapped_column(
        ForeignKey("simulation_runs.id", ondelete="CASCADE"), index=True
    )
    disruption_type: Mapped[DisruptionType] = mapped_column(wire_enum(DisruptionType))
    duration_seconds: Mapped[int | None]
    multiplier: Mapped[float | None]
    affected_entity_ids: Mapped[list[UUID]] = mapped_column(ARRAY(Uuid), default=list)
    sku_ids: Mapped[list[str]] = mapped_column(ARRAY(String), default=list)
    cell_ids: Mapped[list[str]] = mapped_column(ARRAY(String), default=list)
    occurred_at: Mapped[Timestamp] = mapped_column(server_default=func.now())
    trigger: Mapped[str]
    action_taken: Mapped[str]
    starts_at_seconds: Mapped[int] = mapped_column(default=0, server_default="0")
    adaptations: Mapped[list[dict[str, Any]]] = mapped_column(
        JSONB, default=list, server_default="[]"
    )
