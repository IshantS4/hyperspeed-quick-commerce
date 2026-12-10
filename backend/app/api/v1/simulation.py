from uuid import UUID

from fastapi import APIRouter, HTTPException, Request

from app.api.v1.params import AppSettings, Pagination
from app.core.database import DatabaseSession
from app.core.errors import NOT_FOUND_RESPONSE
from app.domain.enums import DispatchMode, SimulationRunStatus
from app.schemas.common import ErrorResponse, PaginationEnvelope
from app.schemas.simulation import (
    AnalyticsComparisonResponse,
    DisruptionEvent,
    DisruptionRequest,
    KpiSnapshot,
    SimulationCreateRequest,
    SimulationRun,
)
from app.services import simulation as service

router = APIRouter(tags=["simulation"])
CONFLICT_RESPONSE = {409: {"model": ErrorResponse, "description": "Invalid run state or pairing"}}


@router.post("/simulations", status_code=202)
def create_simulation(
    payload: SimulationCreateRequest,
    request: Request,
    session: DatabaseSession,
    settings: AppSettings,
    mode: DispatchMode = DispatchMode.OPTIMIZED,
) -> SimulationRun:
    try:
        with session.begin():
            run = service.create_run(session, payload, mode, settings)
    except ValueError as exc:
        raise HTTPException(422) from exc
    worker = getattr(request.app.state, "simulation_worker", None)
    if worker is not None:
        worker.wake.set()
    return run


@router.get("/simulations")
def list_simulations(
    pagination: Pagination,
    session: DatabaseSession,
    status: SimulationRunStatus | None = None,
) -> PaginationEnvelope[SimulationRun]:
    return service.list_runs(session, pagination, status)


@router.get("/simulations/{run_id}", responses=NOT_FOUND_RESPONSE)
def get_simulation(run_id: UUID, session: DatabaseSession) -> SimulationRun:
    try:
        return service.get_run(session, run_id)
    except LookupError as exc:
        raise HTTPException(404) from exc


@router.post(
    "/simulations/{run_id}/disruptions",
    status_code=201,
    responses={**NOT_FOUND_RESPONSE, **CONFLICT_RESPONSE},
)
def inject_disruption(
    run_id: UUID, payload: DisruptionRequest, session: DatabaseSession
) -> DisruptionEvent:
    try:
        with session.begin():
            return service.inject(session, run_id, payload)
    except LookupError as exc:
        raise HTTPException(404) from exc
    except service.SimulationConflict as exc:
        raise HTTPException(409) from exc
    except ValueError as exc:
        raise HTTPException(422) from exc


@router.get("/simulations/{run_id}/metrics", responses=NOT_FOUND_RESPONSE)
def get_simulation_metrics(
    run_id: UUID, pagination: Pagination, session: DatabaseSession
) -> PaginationEnvelope[KpiSnapshot]:
    try:
        return service.get_metrics(session, run_id, pagination)
    except LookupError as exc:
        raise HTTPException(404) from exc


@router.get("/analytics/comparison", responses={**NOT_FOUND_RESPONSE, **CONFLICT_RESPONSE})
def compare_runs(
    baseline_run_id: UUID, optimized_run_id: UUID, session: DatabaseSession
) -> AnalyticsComparisonResponse:
    try:
        return service.compare(session, baseline_run_id, optimized_run_id)
    except LookupError as exc:
        raise HTTPException(404) from exc
    except service.SimulationConflict as exc:
        raise HTTPException(409) from exc
