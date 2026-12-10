from typing import Annotated, Literal

from fastapi import APIRouter, Query

from app.api.v1.params import AppSettings, MapViewport
from app.core.database import DatabaseSession
from app.repositories.operations import Viewport
from app.schemas.operations import (
    DashboardSummaryResponse,
    DashboardTrendResponse,
    MapOperationsResponse,
)
from app.services.operations import dashboard_summary, dashboard_trend, map_snapshot

router = APIRouter(tags=["operations"])


@router.get("/dashboard/summary")
def get_dashboard_summary(
    session: DatabaseSession, settings: AppSettings
) -> DashboardSummaryResponse:
    return dashboard_summary(session, settings)


@router.get("/dashboard/trend")
def get_dashboard_trend(
    session: DatabaseSession, window: Literal["6h", "24h", "7d"] = "24h"
) -> DashboardTrendResponse:
    return dashboard_trend(session, window)


@router.get("/map/operations")
def get_map_operations(
    viewport: Annotated[MapViewport, Query()], session: DatabaseSession, settings: AppSettings
) -> MapOperationsResponse:
    bounds = None
    if (
        viewport.south is not None
        and viewport.west is not None
        and viewport.north is not None
        and viewport.east is not None
    ):
        bounds = Viewport(viewport.south, viewport.west, viewport.north, viewport.east)
    return map_snapshot(session, bounds, settings.geo_grid_cell_size_meters)
