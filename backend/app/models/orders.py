from uuid import UUID

from sqlalchemy import CheckConstraint, ForeignKey, Index, UniqueConstraint, func
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.domain.enums import OrderPriority, OrderStatus
from app.models.base import Base, PrimaryKey, Timestamp, coordinates, wire_enum


class Order(Base):
    __tablename__ = "orders"
    __table_args__ = (
        CheckConstraint("latitude BETWEEN -90 AND 90", name="latitude_range"),
        CheckConstraint("longitude BETWEEN -180 AND 180", name="longitude_range"),
        CheckConstraint("sla_deadline_at >= placed_at", name="valid_sla_deadline"),
        CheckConstraint("delivered_at >= placed_at", name="delivery_after_placement"),
        CheckConstraint(
            "(status = 'delivered') = (delivered_at IS NOT NULL)", name="delivery_state"
        ),
        Index("ix_orders_viewport", "latitude", "longitude"),
    )

    id: Mapped[PrimaryKey]
    order_code: Mapped[str] = mapped_column(unique=True)
    status: Mapped[OrderStatus] = mapped_column(wire_enum(OrderStatus), index=True)
    priority: Mapped[OrderPriority] = mapped_column(wire_enum(OrderPriority))
    latitude: Mapped[float]
    longitude: Mapped[float]
    delivery_address_label: Mapped[str] = mapped_column(index=True)
    placed_at: Mapped[Timestamp] = mapped_column(server_default=func.now())
    sla_deadline_at: Mapped[Timestamp]
    assigned_store_id: Mapped[UUID | None] = mapped_column(ForeignKey("stores.id"), index=True)
    assigned_rider_id: Mapped[UUID | None] = mapped_column(ForeignKey("riders.id"), index=True)
    batch_id: Mapped[UUID | None] = mapped_column(ForeignKey("order_batches.id"), index=True)
    route_plan_id: Mapped[UUID | None] = mapped_column(ForeignKey("route_plans.id"), index=True)
    simulation_run_id: Mapped[UUID | None] = mapped_column(
        ForeignKey("simulation_runs.id"), index=True
    )
    delivered_at: Mapped[Timestamp | None]
    is_simulated: Mapped[bool] = mapped_column(index=True)
    items: Mapped[list["OrderItem"]] = relationship(
        back_populates="order",
        cascade="all, delete-orphan",
        passive_deletes=True,
        order_by="OrderItem.sku_id",
    )

    @property
    def customer_location(self) -> dict[str, float]:
        return coordinates(self.latitude, self.longitude)


class OrderItem(Base):
    __tablename__ = "order_items"
    __table_args__ = (
        UniqueConstraint("order_id", "sku_id", name="uq_order_items_order_id_sku_id"),
        CheckConstraint("quantity > 0", name="positive_quantity"),
    )

    id: Mapped[PrimaryKey]
    order_id: Mapped[UUID] = mapped_column(ForeignKey("orders.id", ondelete="CASCADE"), index=True)
    sku_id: Mapped[str] = mapped_column(index=True)
    quantity: Mapped[int]
    order: Mapped[Order] = relationship(back_populates="items")


class EtaPrediction(Base):
    __tablename__ = "eta_predictions"
    __table_args__ = (
        CheckConstraint("eta_seconds >= 0", name="eta_nonnegative"),
        CheckConstraint("confidence BETWEEN 0 AND 1", name="confidence_range"),
        Index("ix_eta_predictions_order_calculated", "order_id", "calculated_at"),
    )

    id: Mapped[PrimaryKey]
    order_id: Mapped[UUID] = mapped_column(ForeignKey("orders.id", ondelete="CASCADE"), index=True)
    predicted_eta_at: Mapped[Timestamp]
    eta_seconds: Mapped[float]
    confidence: Mapped[float | None]
    model_version: Mapped[str]
    calculated_at: Mapped[Timestamp] = mapped_column(server_default=func.now())
    is_simulated: Mapped[bool]
