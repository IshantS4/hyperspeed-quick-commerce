from fastapi import APIRouter, Request

from app.integrations.health import get_dependency_health
from app.schemas.operations import HealthResponse

router = APIRouter(tags=["health"])


@router.get("/health")
async def health(request: Request) -> HealthResponse:
    return await get_dependency_health(request.app.state.settings)
