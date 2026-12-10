from datetime import UTC
from typing import Annotated, Generic, TypeVar
from uuid import UUID

from pydantic import (
    AfterValidator,
    AwareDatetime,
    BaseModel,
    ConfigDict,
    Field,
    NonNegativeInt,
    PositiveInt,
)

from app.core.config import MAX_PAGE_SIZE

UtcTimestamp = Annotated[AwareDatetime, AfterValidator(lambda dt: dt.astimezone(UTC))]
Latitude = Annotated[float, Field(ge=-90, le=90)]
Longitude = Annotated[float, Field(ge=-180, le=180)]
Percent = Annotated[float, Field(ge=0, le=100)]
UnitRatio = Annotated[float, Field(ge=0, le=1)]
NonEmptyString = Annotated[str, Field(min_length=1)]
MAX_ORDER_ITEM_QUANTITY = 2_147_483_647
OrderQuantity = Annotated[int, Field(strict=True, gt=0, le=MAX_ORDER_ITEM_QUANTITY)]


class ContractModel(BaseModel):
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)


class Coordinate(ContractModel):
    latitude: Latitude
    longitude: Longitude


class GeoGridReference(ContractModel):
    cell_id: str
    grid_x: int
    grid_y: int


class GeoGridCell(GeoGridReference):
    center_latitude: Latitude
    center_longitude: Longitude
    store_ids: list[UUID]
    rider_ids: list[UUID]
    order_ids: list[UUID]


class DecisionReason(ContractModel):
    code: str
    message: str
    value: float | None = None


T = TypeVar("T")


class PaginationEnvelope(ContractModel, Generic[T]):
    items: list[T]
    total: NonNegativeInt
    page: PositiveInt
    page_size: Annotated[int, Field(ge=1, le=MAX_PAGE_SIZE)]


class ErrorDetail(ContractModel):
    location: list[str | int]
    type: str


class ApiError(ContractModel):
    code: str
    message: str
    details: list[ErrorDetail]
    request_id: UUID


class ErrorResponse(ContractModel):
    error: ApiError
