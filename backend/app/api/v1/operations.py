from typing import Annotated, Literal
from uuid import UUID

from fastapi import APIRouter, HTTPException, Query

from app.api.v1.params import AppSettings, MapViewport
from app.core.database import DatabaseSession
from app.core.errors import NOT_FOUND_RESPONSE
from app.repositories.operations import Viewport
from app.schemas.operations import (
    DashboardSummaryResponse,
    DashboardTrendResponse,
    MapOperationsResponse,
    SimulationMapHistory,
)
from app.services.operations import dashboard_summary, dashboard_trend, map_snapshot
from app.services.simulation_map import map_history

router = APIRouter(tags=["operations"])


@router.get("/map/simulation-history", responses=NOT_FOUND_RESPONSE)
def get_simulation_map_history(
    session: DatabaseSession, run_id: UUID | None = None, prefer_running: bool = False
) -> SimulationMapHistory | None:
    try:
        return map_history(session, run_id, prefer_running=prefer_running)
    except LookupError as exc:
        raise HTTPException(404) from exc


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
