from typing import Annotated, Self

from fastapi import Depends, Query, Request
from pydantic import Field, PositiveInt, model_validator

from app.core.config import DEFAULT_PAGE_SIZE, MAX_PAGE_SIZE, Settings
from app.schemas.common import ContractModel, Latitude, Longitude


class PaginationParams(ContractModel):
    page: PositiveInt = 1
    page_size: Annotated[int, Field(ge=1, le=MAX_PAGE_SIZE)] = DEFAULT_PAGE_SIZE


class MapViewport(ContractModel):
    south: Latitude | None = None
    west: Longitude | None = None
    north: Latitude | None = None
    east: Longitude | None = None
    zoom: Annotated[int, Field(ge=0)] | None = None

    @model_validator(mode="after")
    def validate_bounds(self) -> Self:
        bounds = (self.south, self.west, self.north, self.east)
        if any(bound is not None for bound in bounds) and any(bound is None for bound in bounds):
            raise ValueError("south, west, north and east must be provided together")
        if self.south is not None and self.north is not None and self.south >= self.north:
            raise ValueError("south must be below north")
        return self


def get_pagination(
    page: Annotated[PositiveInt, Query()] = 1,
    page_size: Annotated[int, Query(ge=1, le=MAX_PAGE_SIZE)] = DEFAULT_PAGE_SIZE,
) -> PaginationParams:
    return PaginationParams(page=page, page_size=page_size)


Pagination = Annotated[PaginationParams, Depends(get_pagination)]


def get_app_settings(request: Request) -> Settings:
    return request.app.state.settings


AppSettings = Annotated[Settings, Depends(get_app_settings)]
