from typing import Annotated, Self
from uuid import UUID

from pydantic import Field, NonNegativeFloat, model_validator

from app.domain.enums import EtaStatus, OrderPriority, OrderStatus
from app.schemas.common import (
    MAX_ORDER_ITEM_QUANTITY,
    ContractModel,
    Coordinate,
    NonEmptyString,
    OrderQuantity,
    UnitRatio,
    UtcTimestamp,
)


class OrderItem(ContractModel):
    sku_id: NonEmptyString
    quantity: OrderQuantity


class OrderCreateRequest(ContractModel):
    customer_location: Coordinate
    delivery_address_label: NonEmptyString
    items: Annotated[list[OrderItem], Field(min_length=1)]
    priority: OrderPriority = OrderPriority.NORMAL
    is_simulated: bool

    def quantities_by_sku(self) -> dict[str, int]:
        quantities: dict[str, int] = {}
        for item in self.items:
            quantities[item.sku_id] = quantities.get(item.sku_id, 0) + item.quantity
        return quantities

    @model_validator(mode="after")
    def validate_sku_totals(self) -> Self:
        if any(
            quantity > MAX_ORDER_ITEM_QUANTITY for quantity in self.quantities_by_sku().values()
        ):
            raise ValueError("Total quantity per SKU exceeds the maximum order item quantity")
        return self


class Order(OrderCreateRequest):
    id: UUID
    order_code: str
    status: OrderStatus
    priority: OrderPriority
    placed_at: UtcTimestamp
    sla_deadline_at: UtcTimestamp
    assigned_store_id: UUID | None
    assigned_rider_id: UUID | None
    batch_id: UUID | None
    route_plan_id: UUID | None
    predicted_eta_at: UtcTimestamp | None
    eta_seconds: NonNegativeFloat | None
    eta_status: EtaStatus
    delivered_at: UtcTimestamp | None

    @model_validator(mode="after")
    def validate_timeline(self) -> Self:
        if self.sla_deadline_at < self.placed_at:
            raise ValueError("sla_deadline_at must be at or after placed_at")
        if self.delivered_at is not None and self.delivered_at < self.placed_at:
            raise ValueError("delivered_at must be at or after placed_at")
        return self


class EtaPrediction(ContractModel):
    order_id: UUID
    predicted_eta_at: UtcTimestamp
    eta_seconds: NonNegativeFloat
    confidence: UnitRatio | None
    model_version: str
    calculated_at: UtcTimestamp
    is_simulated: bool


class OrderEtaResponse(ContractModel):
    eta: EtaPrediction | None
    eta_status: EtaStatus
    is_simulated: bool


class OrderCreateResponse(OrderEtaResponse):
    order: Order
