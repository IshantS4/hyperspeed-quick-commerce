from fastapi import APIRouter

from app.schemas.arena import ArenaReport
from app.simulation.arena import run_arena

router = APIRouter(tags=["battle-arena"])


@router.post("/arena/benchmark")
def benchmark() -> ArenaReport:
    return run_arena()
