from uuid import UUID

from fastapi import APIRouter

from app.api.v1.params import Pagination
from app.core.errors import STUB_RESPONSE, not_implemented
from app.domain.enums import DispatchMode, SimulationRunStatus
from app.schemas.common import PaginationEnvelope
from app.schemas.simulation import (
    AnalyticsComparisonResponse,
    DisruptionEvent,
    DisruptionRequest,
    KpiSnapshot,
    SimulationCreateRequest,
    SimulationRun,
)

router = APIRouter(tags=["simulation"], responses=STUB_RESPONSE)


@router.post("/simulations", status_code=202)
async def create_simulation(
    payload: SimulationCreateRequest,
    mode: DispatchMode = DispatchMode.OPTIMIZED,
) -> SimulationRun:
    raise not_implemented()


@router.get("/simulations")
async def list_simulations(
    pagination: Pagination,
    status: SimulationRunStatus | None = None,
) -> PaginationEnvelope[SimulationRun]:
    raise not_implemented()


@router.get("/simulations/{run_id}")
async def get_simulation(run_id: UUID) -> SimulationRun:
    raise not_implemented()


@router.post("/simulations/{run_id}/disruptions", status_code=201)
async def inject_disruption(run_id: UUID, payload: DisruptionRequest) -> DisruptionEvent:
    raise not_implemented()


@router.get("/simulations/{run_id}/metrics")
async def get_simulation_metrics(
    run_id: UUID, pagination: Pagination
) -> PaginationEnvelope[KpiSnapshot]:
    raise not_implemented()


@router.get("/analytics/comparison")
async def compare_runs(
    baseline_run_id: UUID, optimized_run_id: UUID
) -> AnalyticsComparisonResponse:
    raise not_implemented()
