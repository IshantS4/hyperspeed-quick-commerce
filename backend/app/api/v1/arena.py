from typing import Annotated

from fastapi import APIRouter, HTTPException, Query

from app.schemas.arena import ArenaReport
from app.simulation.arena import ArenaScenariosUnavailableError, run_arena

router = APIRouter(tags=["battle-arena"])


@router.post("/arena/benchmark", responses={503: {"description": "Demo scenarios unavailable"}})
def benchmark(
    previous_surge_seed: Annotated[int | None, Query(ge=0)] = None,
    previous_pressure_seed: Annotated[int | None, Query(ge=0)] = None,
) -> ArenaReport:
    try:
        return run_arena(previous_surge_seed, previous_pressure_seed)
    except ArenaScenariosUnavailableError as failure:
        raise HTTPException(status_code=503, detail=str(failure)) from failure
