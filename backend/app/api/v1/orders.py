from uuid import UUID

from fastapi import APIRouter, HTTPException

from app.api.v1.params import AppSettings, Pagination
from app.core.database import DatabaseSession
from app.core.errors import NOT_FOUND_RESPONSE
from app.domain.enums import OrderStatus, SlaState
from app.repositories import orders
from app.schemas.common import PaginationEnvelope
from app.schemas.orders import Order, OrderCreateRequest, OrderCreateResponse, OrderEtaResponse
from app.services import orders as service

router = APIRouter(tags=["orders"])


@router.get("/orders")
def list_orders(
    session: DatabaseSession,
    settings: AppSettings,
    pagination: Pagination,
    status: OrderStatus | None = None,
    zone: str | None = None,
    sla_state: SlaState | None = None,
    is_simulated: bool | None = None,
) -> PaginationEnvelope[Order]:
    return service.list_orders(
        session,
        settings,
        page=pagination.page,
        page_size=pagination.page_size,
        status=status,
        zone=zone,
        sla_state=sla_state,
        is_simulated=is_simulated,
    )


@router.post("/orders", status_code=201)
def create_order(
    payload: OrderCreateRequest, session: DatabaseSession, settings: AppSettings
) -> OrderCreateResponse:
    with session.begin():
        return service.create_order(session, payload, settings)


@router.get("/orders/{order_id}", responses=NOT_FOUND_RESPONSE)
def get_order(order_id: UUID, session: DatabaseSession) -> Order:
    result = orders.get_order(session, order_id)
    if result is None:
        raise HTTPException(404)
    return service.order_response(*result)


@router.get("/orders/{order_id}/eta", responses=NOT_FOUND_RESPONSE)
def get_order_eta(order_id: UUID, session: DatabaseSession) -> OrderEtaResponse:
    result = orders.get_order(session, order_id)
    if result is None:
        raise HTTPException(404)
    return service.eta_response(*result)
