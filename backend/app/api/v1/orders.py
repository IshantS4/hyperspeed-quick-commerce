from uuid import UUID

from fastapi import APIRouter

from app.api.v1.params import Pagination
from app.core.errors import STUB_RESPONSE, not_implemented
from app.domain.enums import OrderStatus, SlaState
from app.schemas.common import PaginationEnvelope
from app.schemas.orders import Order, OrderCreateRequest, OrderCreateResponse, OrderEtaResponse

router = APIRouter(tags=["orders"], responses=STUB_RESPONSE)


@router.get("/orders")
async def list_orders(
    pagination: Pagination,
    status: OrderStatus | None = None,
    zone: str | None = None,
    sla_state: SlaState | None = None,
    is_simulated: bool | None = None,
) -> PaginationEnvelope[Order]:
    raise not_implemented()


@router.post("/orders", status_code=201)
async def create_order(payload: OrderCreateRequest) -> OrderCreateResponse:
    raise not_implemented()


@router.get("/orders/{order_id}")
async def get_order(order_id: UUID) -> Order:
    raise not_implemented()


@router.get("/orders/{order_id}/eta")
async def get_order_eta(order_id: UUID) -> OrderEtaResponse:
    raise not_implemented()
