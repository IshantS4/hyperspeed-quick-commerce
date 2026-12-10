from uuid import UUID

from fastapi import APIRouter, HTTPException

from app.api.v1.params import Pagination
from app.core.database import DatabaseSession
from app.core.errors import NOT_FOUND_RESPONSE
from app.domain.enums import RiderStatus, StoreStatus
from app.schemas.common import PaginationEnvelope
from app.schemas.fleet import Rider, RiderDetailResponse, Store, StoreDetailResponse
from app.services import fleet as service

router = APIRouter(tags=["fleet"])


@router.get("/stores")
def list_stores(
    session: DatabaseSession,
    pagination: Pagination,
    status: StoreStatus | None = None,
) -> PaginationEnvelope[Store]:
    return service.list_stores(session, status, pagination.page, pagination.page_size)


@router.get("/stores/{store_id}", responses=NOT_FOUND_RESPONSE)
def get_store(store_id: UUID, session: DatabaseSession) -> StoreDetailResponse:
    store = service.get_store(session, store_id)
    if store is None:
        raise HTTPException(404)
    return store


@router.get("/riders")
def list_riders(
    session: DatabaseSession,
    pagination: Pagination,
    status: RiderStatus | None = None,
) -> PaginationEnvelope[Rider]:
    return service.list_riders(session, status, pagination.page, pagination.page_size)


@router.get("/riders/{rider_id}", responses=NOT_FOUND_RESPONSE)
def get_rider(rider_id: UUID, session: DatabaseSession) -> RiderDetailResponse:
    rider = service.get_rider(session, rider_id)
    if rider is None:
        raise HTTPException(404)
    return rider
