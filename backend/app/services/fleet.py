from uuid import UUID

from sqlalchemy.orm import Session

from app.domain.enums import RiderStatus, StoreStatus
from app.repositories import fleet
from app.schemas.common import PaginationEnvelope
from app.schemas.dispatch import DispatchAssignment
from app.schemas.fleet import InventoryItem, Rider, RiderDetailResponse, Store, StoreDetailResponse


def list_stores(
    session: Session, status: StoreStatus | None, page: int, page_size: int
) -> PaginationEnvelope[Store]:
    total, stores = fleet.list_stores(session, status, (page - 1) * page_size, page_size)
    return PaginationEnvelope[Store](
        items=[Store.model_validate(store, from_attributes=True) for store in stores],
        total=total,
        page=page,
        page_size=page_size,
    )


def get_store(session: Session, store_id: UUID) -> StoreDetailResponse | None:
    store = fleet.get_store(session, store_id)
    if store is None:
        return None
    return StoreDetailResponse(
        **Store.model_validate(store, from_attributes=True).model_dump(),
        inventory=[
            InventoryItem.model_validate(item, from_attributes=True) for item in store.inventory
        ],
    )


def list_riders(
    session: Session, status: RiderStatus | None, page: int, page_size: int
) -> PaginationEnvelope[Rider]:
    total, riders = fleet.list_riders(session, status, (page - 1) * page_size, page_size)
    return PaginationEnvelope[Rider](
        items=[Rider.model_validate(rider, from_attributes=True) for rider in riders],
        total=total,
        page=page,
        page_size=page_size,
    )


def get_rider(session: Session, rider_id: UUID) -> RiderDetailResponse | None:
    rider = fleet.get_rider(session, rider_id)
    if rider is None:
        return None
    return RiderDetailResponse(
        **Rider.model_validate(rider, from_attributes=True).model_dump(),
        assignments=[
            DispatchAssignment.model_validate(assignment, from_attributes=True)
            for assignment in fleet.rider_assignments(session, rider_id)
        ],
    )
