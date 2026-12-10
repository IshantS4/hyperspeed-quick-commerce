from uuid import UUID

from sqlalchemy import CheckConstraint, ForeignKey, Index, UniqueConstraint, func
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.domain.enums import RiderStatus, StoreStatus
from app.models.base import Base, PrimaryKey, Timestamp, coordinates, wire_enum


class Store(Base):
    __tablename__ = "stores"
    __table_args__ = (
        CheckConstraint("latitude BETWEEN -90 AND 90", name="latitude_range"),
        CheckConstraint("longitude BETWEEN -180 AND 180", name="longitude_range"),
        CheckConstraint("current_load BETWEEN 0 AND load_capacity", name="load_within_capacity"),
        CheckConstraint("load_capacity > 0", name="positive_load_capacity"),
        Index("ix_stores_viewport", "latitude", "longitude"),
    )

    id: Mapped[PrimaryKey]
    store_code: Mapped[str] = mapped_column(unique=True)
    name: Mapped[str]
    latitude: Mapped[float]
    longitude: Mapped[float]
    status: Mapped[StoreStatus] = mapped_column(wire_enum(StoreStatus), index=True)
    current_load: Mapped[int] = mapped_column(default=0)
    load_capacity: Mapped[int]
    created_at: Mapped[Timestamp] = mapped_column(server_default=func.now())
    updated_at: Mapped[Timestamp] = mapped_column(server_default=func.now(), onupdate=func.now())
    is_simulated: Mapped[bool]
    inventory: Mapped[list["InventoryItem"]] = relationship(
        back_populates="store",
        cascade="all, delete-orphan",
        passive_deletes=True,
        order_by="InventoryItem.sku_id",
    )

    @property
    def location(self) -> dict[str, float]:
        return coordinates(self.latitude, self.longitude)


class InventoryItem(Base):
    __tablename__ = "inventory_items"
    __table_args__ = (
        UniqueConstraint("store_id", "sku_id", name="uq_inventory_items_store_id_sku_id"),
        CheckConstraint(
            "reserved_quantity BETWEEN 0 AND available_quantity", name="stock_within_available"
        ),
    )

    id: Mapped[PrimaryKey]
    store_id: Mapped[UUID] = mapped_column(ForeignKey("stores.id", ondelete="CASCADE"), index=True)
    sku_id: Mapped[str] = mapped_column(index=True)
    available_quantity: Mapped[int]
    reserved_quantity: Mapped[int] = mapped_column(default=0)
    updated_at: Mapped[Timestamp] = mapped_column(server_default=func.now(), onupdate=func.now())
    store: Mapped[Store] = relationship(back_populates="inventory")


class Rider(Base):
    __tablename__ = "riders"
    __table_args__ = (
        CheckConstraint("latitude BETWEEN -90 AND 90", name="latitude_range"),
        CheckConstraint("longitude BETWEEN -180 AND 180", name="longitude_range"),
        CheckConstraint("heading_degrees BETWEEN 0 AND 360", name="heading_range"),
        CheckConstraint("workload_seconds_today >= 0", name="workload_nonnegative"),
        CheckConstraint(
            "current_order_count BETWEEN 0 AND max_order_capacity", name="orders_within_capacity"
        ),
        CheckConstraint("max_order_capacity > 0", name="positive_order_capacity"),
        Index("ix_riders_viewport", "latitude", "longitude"),
    )

    id: Mapped[PrimaryKey]
    rider_code: Mapped[str] = mapped_column(unique=True)
    name: Mapped[str]
    status: Mapped[RiderStatus] = mapped_column(wire_enum(RiderStatus), index=True)
    latitude: Mapped[float]
    longitude: Mapped[float]
    heading_degrees: Mapped[float | None]
    current_order_count: Mapped[int] = mapped_column(default=0)
    max_order_capacity: Mapped[int]
    on_shift_since: Mapped[Timestamp | None]
    break_due_at: Mapped[Timestamp | None]
    workload_seconds_today: Mapped[int] = mapped_column(default=0)
    is_simulated: Mapped[bool]

    @property
    def current_location(self) -> dict[str, float]:
        return coordinates(self.latitude, self.longitude)


class RiderLocation(Base):
    __tablename__ = "rider_locations"
    __table_args__ = (
        CheckConstraint("latitude BETWEEN -90 AND 90", name="latitude_range"),
        CheckConstraint("longitude BETWEEN -180 AND 180", name="longitude_range"),
        CheckConstraint("heading_degrees BETWEEN 0 AND 360", name="heading_range"),
        Index("ix_rider_locations_rider_time", "rider_id", "recorded_at"),
    )

    id: Mapped[PrimaryKey]
    rider_id: Mapped[UUID] = mapped_column(ForeignKey("riders.id", ondelete="CASCADE"), index=True)
    latitude: Mapped[float]
    longitude: Mapped[float]
    heading_degrees: Mapped[float | None]
    recorded_at: Mapped[Timestamp] = mapped_column(server_default=func.now())
