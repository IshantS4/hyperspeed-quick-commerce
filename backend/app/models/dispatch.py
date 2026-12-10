from typing import Any
from uuid import UUID

from sqlalchemy import CheckConstraint, ForeignKey, UniqueConstraint, Uuid, func
from sqlalchemy.dialects.postgresql import ARRAY, JSONB
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.domain.enums import RoutingMode, SolverStatus, StopType
from app.models.base import Base, PrimaryKey, Timestamp, coordinates, wire_enum
from app.models.fleet import Rider


class DispatchPlan(Base):
    __tablename__ = "dispatch_plans"
    __table_args__ = (
        CheckConstraint("planning_window_seconds > 0", name="positive_planning_window"),
    )

    id: Mapped[PrimaryKey]
    created_at: Mapped[Timestamp] = mapped_column(server_default=func.now())
    planning_window_seconds: Mapped[int]
    simulation_run_id: Mapped[UUID | None] = mapped_column(
        ForeignKey("simulation_runs.id"), index=True
    )
    unassigned_orders: Mapped[list[dict[str, Any]]] = mapped_column(JSONB, default=list)
    diagnostics: Mapped[dict[str, Any] | None] = mapped_column(JSONB)
    is_simulated: Mapped[bool]
    assignments: Mapped[list["DispatchAssignment"]] = relationship(
        cascade="all, delete-orphan", passive_deletes=True
    )


class DispatchAssignment(Base):
    __tablename__ = "dispatch_assignments"
    __table_args__ = (
        CheckConstraint("estimated_delivery_time_seconds >= 0", name="delivery_time_nonnegative"),
        CheckConstraint("estimated_distance_meters >= 0", name="distance_nonnegative"),
    )

    id: Mapped[PrimaryKey]
    dispatch_plan_id: Mapped[UUID] = mapped_column(
        ForeignKey("dispatch_plans.id", ondelete="CASCADE"), index=True
    )
    store_id: Mapped[UUID] = mapped_column(ForeignKey("stores.id"), index=True)
    rider_id: Mapped[UUID] = mapped_column(ForeignKey("riders.id"), index=True)
    batch_id: Mapped[UUID | None] = mapped_column(ForeignKey("order_batches.id"), index=True)
    route_plan_id: Mapped[UUID] = mapped_column(ForeignKey("route_plans.id"), index=True)
    order_ids: Mapped[list[UUID]] = mapped_column(ARRAY(Uuid))
    predicted_eta_at: Mapped[Timestamp]
    estimated_delivery_time_seconds: Mapped[float]
    estimated_distance_meters: Mapped[float]
    decision_reasons: Mapped[list[dict[str, Any]]] = mapped_column(JSONB, default=list)


class OrderBatch(Base):
    __tablename__ = "order_batches"
    __table_args__ = (
        CheckConstraint("estimated_savings_seconds >= 0", name="savings_nonnegative"),
        CheckConstraint("total_distance_meters >= 0", name="distance_nonnegative"),
        CheckConstraint("total_duration_seconds >= 0", name="duration_nonnegative"),
    )

    id: Mapped[PrimaryKey]
    store_id: Mapped[UUID] = mapped_column(ForeignKey("stores.id"), index=True)
    created_at: Mapped[Timestamp] = mapped_column(server_default=func.now())
    estimated_savings_seconds: Mapped[float]
    total_distance_meters: Mapped[float]
    total_duration_seconds: Mapped[float]


class RoutePlan(Base):
    __tablename__ = "route_plans"
    __table_args__ = (
        CheckConstraint("total_distance_meters >= 0", name="distance_nonnegative"),
        CheckConstraint("total_duration_seconds >= 0", name="duration_nonnegative"),
    )

    id: Mapped[PrimaryKey]
    store_id: Mapped[UUID] = mapped_column(ForeignKey("stores.id"), index=True)
    rider_id: Mapped[UUID] = mapped_column(ForeignKey("riders.id"), index=True)
    routing_mode: Mapped[RoutingMode] = mapped_column(wire_enum(RoutingMode))
    total_distance_meters: Mapped[float]
    total_duration_seconds: Mapped[float]
    solver_status: Mapped[SolverStatus] = mapped_column(wire_enum(SolverStatus), index=True)
    created_at: Mapped[Timestamp] = mapped_column(server_default=func.now())
    rider: Mapped[Rider] = relationship()
    stops: Mapped[list["RouteStop"]] = relationship(
        cascade="all, delete-orphan", passive_deletes=True, order_by="RouteStop.sequence"
    )

    @property
    def order_ids(self) -> list[UUID]:
        return list(dict.fromkeys(stop.order_id for stop in self.stops))


class RouteStop(Base):
    __tablename__ = "route_stops"
    __table_args__ = (
        UniqueConstraint("route_plan_id", "sequence", name="uq_route_stops_route_plan_id_sequence"),
        CheckConstraint("sequence > 0", name="positive_sequence"),
        CheckConstraint("latitude BETWEEN -90 AND 90", name="latitude_range"),
        CheckConstraint("longitude BETWEEN -180 AND 180", name="longitude_range"),
    )

    id: Mapped[PrimaryKey]
    route_plan_id: Mapped[UUID] = mapped_column(
        ForeignKey("route_plans.id", ondelete="CASCADE"), index=True
    )
    sequence: Mapped[int]
    stop_type: Mapped[StopType] = mapped_column(wire_enum(StopType))
    order_id: Mapped[UUID] = mapped_column(ForeignKey("orders.id"), index=True)
    latitude: Mapped[float]
    longitude: Mapped[float]
    estimated_arrival_at: Mapped[Timestamp]

    @property
    def location(self) -> dict[str, float]:
        return coordinates(self.latitude, self.longitude)
