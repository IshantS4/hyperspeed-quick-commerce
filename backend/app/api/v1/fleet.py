from uuid import UUID

from fastapi import APIRouter

from app.api.v1.params import Pagination
from app.core.errors import STUB_RESPONSE, not_implemented
from app.domain.enums import RiderStatus, StoreStatus
from app.schemas.common import PaginationEnvelope
from app.schemas.fleet import Rider, RiderDetailResponse, Store, StoreDetailResponse

router = APIRouter(tags=["fleet"], responses=STUB_RESPONSE)


@router.get("/stores")
async def list_stores(
    pagination: Pagination,
    status: StoreStatus | None = None,
) -> PaginationEnvelope[Store]:
    raise not_implemented()


@router.get("/stores/{store_id}")
async def get_store(store_id: UUID) -> StoreDetailResponse:
    raise not_implemented()


@router.get("/riders")
async def list_riders(
    pagination: Pagination,
    status: RiderStatus | None = None,
) -> PaginationEnvelope[Rider]:
    raise not_implemented()


@router.get("/riders/{rider_id}")
async def get_rider(rider_id: UUID) -> RiderDetailResponse:
    raise not_implemented()
