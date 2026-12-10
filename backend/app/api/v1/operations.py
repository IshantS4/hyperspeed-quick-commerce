from typing import Annotated

from fastapi import APIRouter, Query

from app.api.v1.params import MapViewport
from app.core.errors import STUB_RESPONSE, not_implemented
from app.schemas.operations import DashboardSummaryResponse, MapOperationsResponse

router = APIRouter(tags=["operations"], responses=STUB_RESPONSE)


@router.get("/dashboard/summary")
async def get_dashboard_summary() -> DashboardSummaryResponse:
    raise not_implemented()


@router.get("/map/operations")
async def get_map_operations(viewport: Annotated[MapViewport, Query()]) -> MapOperationsResponse:
    raise not_implemented()
