from uuid import UUID

from fastapi import APIRouter, HTTPException

from app.api.v1.params import AppSettings
from app.core.database import DatabaseSession
from app.core.errors import NOT_FOUND_RESPONSE
from app.schemas.dispatch import DispatchOptimizeRequest, DispatchPlan
from app.services import dispatch_service
from app.services.dispatch_persistence import get_dispatch_plan as read_plan

router = APIRouter(tags=["dispatch"], responses=NOT_FOUND_RESPONSE)


@router.post("/dispatch/optimize")
def optimize_dispatch(
    payload: DispatchOptimizeRequest,
    session: DatabaseSession,
    settings: AppSettings,
) -> DispatchPlan:
    try:
        with session.begin():
            return dispatch_service.optimize_dispatch(session, payload, settings)
    except dispatch_service.SimulationRunNotFound as exc:
        raise HTTPException(404) from exc


@router.get("/dispatch/plans/{dispatch_plan_id}")
def get_dispatch_plan(dispatch_plan_id: UUID, session: DatabaseSession) -> DispatchPlan:
    plan = read_plan(session, dispatch_plan_id)
    if plan is None:
        raise HTTPException(404)
    return plan
