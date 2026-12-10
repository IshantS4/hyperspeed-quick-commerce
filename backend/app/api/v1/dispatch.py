from uuid import UUID

from fastapi import APIRouter

from app.core.errors import STUB_RESPONSE, not_implemented
from app.schemas.dispatch import DispatchOptimizeRequest, DispatchPlan

router = APIRouter(tags=["dispatch"], responses=STUB_RESPONSE)


@router.post("/dispatch/optimize")
async def optimize_dispatch(payload: DispatchOptimizeRequest) -> DispatchPlan:
    raise not_implemented()


@router.get("/dispatch/plans/{dispatch_plan_id}")
async def get_dispatch_plan(dispatch_plan_id: UUID) -> DispatchPlan:
    raise not_implemented()
