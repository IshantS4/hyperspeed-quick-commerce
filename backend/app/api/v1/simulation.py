from uuid import UUID

from fastapi import APIRouter, HTTPException, Request

from app.api.v1.params import AppSettings, Pagination
from app.core.database import DatabaseSession
from app.core.errors import NOT_FOUND_RESPONSE
from app.domain.enums import DispatchMode, OrderStatus, SimulationRunStatus, SlaState
from app.repositories.sla import order_sla_state
from app.schemas.common import ErrorResponse, PaginationEnvelope
from app.schemas.operations import SimulationOperationsResponse
from app.schemas.simulation import (
    AnalyticsComparisonResponse,
    DisruptionEvent,
    DisruptionRequest,
    KpiSnapshot,
    SimulationAnalyticsResponse,
    SimulationCreateRequest,
    SimulationOrdersResponse,
    SimulationRun,
    SimulationRunActivity,
)
from app.services import simulation as service
from app.services.simulation_map import map_history
from app.simulation.generator import sku_ids
from app.simulation.simulation_2_catalog import PRODUCT_NAMES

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
def get_simulation(run_id: UUID, session: DatabaseSession, request: Request) -> SimulationRun:
    try:
        run = service.get_run(session, run_id)
    except LookupError as exc:
        raise HTTPException(404) from exc
    return attach_live_metrics(request, run)


def attach_live_metrics(request: Request, run: SimulationRun) -> SimulationRun:
    worker = getattr(request.app.state, "simulation_worker", None)
    snapshot = worker.get_order_snapshot(run.id) if worker is not None else None
    if snapshot is not None and run.status in (
        SimulationRunStatus.RUNNING,
        SimulationRunStatus.CANCELLED,
    ):
        run.live_metrics = snapshot.metrics
    return run


@router.post("/simulations/{run_id}/stop", responses={**NOT_FOUND_RESPONSE, **CONFLICT_RESPONSE})
def stop_simulation(run_id: UUID, session: DatabaseSession, request: Request) -> SimulationRun:
    try:
        with session.begin():
            run = service.stop_run(session, run_id)
    except LookupError as exc:
        raise HTTPException(404) from exc
    except service.SimulationConflict as exc:
        raise HTTPException(409) from exc
    worker = getattr(request.app.state, "simulation_worker", None)
    if worker is not None:
        worker.request_stop(run_id)
    return attach_live_metrics(request, run)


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


@router.get("/simulations/{run_id}/analytics", responses=NOT_FOUND_RESPONSE)
def get_simulation_analytics(
    run_id: UUID, session: DatabaseSession, request: Request
) -> SimulationAnalyticsResponse:
    try:
        row = service.read_run(session, run_id)
        run = service.get_run(session, run_id)
    except LookupError as exc:
        raise HTTPException(404) from exc
    activity = None
    worker = getattr(request.app.state, "simulation_worker", None)
    if row.analytics_summary is not None:
        activity = SimulationRunActivity.model_validate(row.analytics_summary)
    elif worker is not None and run.scenario is not None:
        activity = worker.get_activity(run_id, run.scenario)
    return SimulationAnalyticsResponse(run=attach_live_metrics(request, run), activity=activity)


@router.get("/simulations/{run_id}/comparison", responses=NOT_FOUND_RESPONSE)
def get_simulation_comparison(
    run_id: UUID, session: DatabaseSession
) -> AnalyticsComparisonResponse | None:
    try:
        return service.find_comparison(session, run_id)
    except LookupError as exc:
        raise HTTPException(404) from exc


@router.get(
    "/simulations/{run_id}/operations",
    responses=NOT_FOUND_RESPONSE,
)
def get_simulation_operations(
    run_id: UUID,
    request: Request,
    session: DatabaseSession,
) -> SimulationOperationsResponse:
    worker = getattr(request.app.state, "simulation_worker", None)
    snapshot = worker.get_snapshot(run_id) if worker is not None else None
    if snapshot is not None:
        return snapshot
    try:
        run = service.read_run(session, run_id)
    except LookupError as exc:
        raise HTTPException(404) from exc
    scenario = service.read_scenario(run)
    saved = (run.analytics_summary or {}).get("final_store_inventory")
    if saved is None or scenario is None or scenario.preset != "simulation_2":
        raise HTTPException(404)
    layout = map_history(session, run_id)
    assert layout is not None
    return SimulationOperationsResponse(
        run_id=run.id,
        elapsed_seconds=run.elapsed_seconds,
        progress_percent=run.progress_percent,
        stores=layout.stores,
        service_areas=layout.service_areas,
        riders=[],
        orders=[],
        routes=[],
        geo_grid_cells=[],
        last_updated_at=layout.recorded_at,
        data_mode="simulation",
        demand_cells=layout.demand_cells,
        sku_names={sku: PRODUCT_NAMES[sku] for sku in sku_ids(scenario.sku_count)},
        initial_store_inventory={store.store_id: store.inventory for store in scenario.stores},
        store_inventory=saved,
    )


@router.get("/simulations/{run_id}/orders", responses=NOT_FOUND_RESPONSE)
def list_simulation_orders(
    run_id: UUID,
    request: Request,
    pagination: Pagination,
    order_id: UUID | None = None,
    status: OrderStatus | None = None,
    zone: str | None = None,
    sla_state: SlaState | None = None,
) -> SimulationOrdersResponse:
    worker = getattr(request.app.state, "simulation_worker", None)
    snapshot = worker.get_order_snapshot(run_id) if worker is not None else None
    if snapshot is None:
        raise HTTPException(404)
    zone_key = zone.casefold() if zone is not None else None
    filtered = [
        order
        for order in snapshot.orders
        if (order_id is None or order.id == order_id)
        and (status is None or order.status == status)
        and (zone_key is None or order.delivery_address_label.casefold() == zone_key)
        and (
            sla_state is None
            or order_sla_state(order, snapshot.simulation_time, snapshot.warning_seconds)
            == sla_state
        )
    ]
    offset = (pagination.page - 1) * pagination.page_size
    return SimulationOrdersResponse(
        items=filtered[offset : offset + pagination.page_size],
        total=len(filtered),
        page=pagination.page,
        page_size=pagination.page_size,
        simulation_time=snapshot.simulation_time,
        sku_names=snapshot.sku_names,
        rider_names=snapshot.rider_names,
        dispatch_alerts=[
            alert
            for alert in snapshot.dispatch_alerts
            if alert.kind in ("order_reassigned", "stock_out")
            and (order_id is None or alert.order_id == order_id)
        ],
    )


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
