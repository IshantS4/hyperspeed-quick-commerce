from typing import Annotated, Self
from uuid import UUID

from pydantic import Field, NonNegativeInt, PositiveInt, model_validator

from app.domain.enums import RiderStatus, StoreStatus
from app.schemas.common import ContractModel, Coordinate, NonEmptyString, UtcTimestamp
from app.schemas.dispatch import DispatchAssignment

Heading = Annotated[float, Field(ge=0, le=360)]


class Store(ContractModel):
    id: UUID
    store_code: str
    name: str
    location: Coordinate
    status: StoreStatus
    current_load: NonNegativeInt
    load_capacity: PositiveInt
    created_at: UtcTimestamp
    updated_at: UtcTimestamp
    is_simulated: bool


class InventoryItem(ContractModel):
    id: UUID
    store_id: UUID
    sku_id: NonEmptyString
    available_quantity: NonNegativeInt
    reserved_quantity: NonNegativeInt
    updated_at: UtcTimestamp

    @model_validator(mode="after")
    def validate_quantities(self) -> Self:
        if self.reserved_quantity > self.available_quantity:
            raise ValueError("reserved_quantity cannot exceed available_quantity")
        return self


class StoreDetailResponse(Store):
    inventory: list[InventoryItem]


class Rider(ContractModel):
    id: UUID
    rider_code: str
    name: str
    status: RiderStatus
    current_location: Coordinate
    heading_degrees: Heading | None
    current_order_count: NonNegativeInt
    max_order_capacity: PositiveInt
    on_shift_since: UtcTimestamp | None
    break_due_at: UtcTimestamp | None
    workload_seconds_today: NonNegativeInt
    is_simulated: bool


class RiderDetailResponse(Rider):
    assignments: list[DispatchAssignment]


class RiderLocation(ContractModel):
    rider_id: UUID
    location: Coordinate
    heading_degrees: Heading | None
    recorded_at: UtcTimestamp
