from uuid import UUID

from sqlalchemy import case, select
from sqlalchemy.orm import Session

from app.domain.enums import DisruptionType, SimulationRunStatus, StoreStatus
from app.models.simulation import SimulationRun
from app.schemas.fleet import Store
from app.schemas.operations import SimulationMapHistory
from app.schemas.simulation import SimulationDemandCell
from app.simulation.demand_map import replay_demand_cells
from app.simulation.generator import (
    SUPPORTED_ALGORITHM_VERSIONS,
    normalize_disruption,
    simulation_store_identity,
)
from app.simulation.service_areas import scenario_service_areas

from .simulation import disruption_history, read_run, read_scenario

ARCHIVED_STATUSES = (SimulationRunStatus.COMPLETED, SimulationRunStatus.CANCELLED)


def map_history(
    session: Session, run_id: UUID | None, *, prefer_running: bool = False
) -> SimulationMapHistory | None:
    if run_id is not None:
        run = read_run(session, run_id)
    else:
        archived = SimulationRun.status.in_(ARCHIVED_STATUSES) & (SimulationRun.elapsed_seconds > 0)
        running = SimulationRun.status == SimulationRunStatus.RUNNING
        eligible = (running | archived) if prefer_running else archived
        run = session.scalar(
            select(SimulationRun)
            .where(
                eligible,
                SimulationRun.scenario_config_snapshot["algorithm_version"].astext.is_not(None),
            )
            .order_by(
                case((running, 0), else_=1),
                SimulationRun.ended_at.desc().nulls_last(),
                SimulationRun.id.desc(),
            )
            .limit(1)
        )
    if run is None or (scenario := read_scenario(run)) is None:
        return None

    summary = run.analytics_summary or {}
    stored_cells = summary.get("demand_cells")
    cells: list[SimulationDemandCell] = []
    if stored_cells is not None:
        cells = [SimulationDemandCell.model_validate(cell) for cell in stored_cells]
    elif (
        run.status in ARCHIVED_STATUSES
        and run.elapsed_seconds > 0
        and scenario.algorithm_version.split("/", 1)[0] in SUPPORTED_ALGORITHM_VERSIONS
    ):
        surges = (
            normalize_disruption(event, event.starts_at_seconds).model_dump_json()
            for event in disruption_history(session, run.id)
            if event.disruption_type == DisruptionType.DEMAND_SURGE and event.adaptations
        )
        cells = list(
            replay_demand_cells(
                scenario.model_dump_json(),
                run.elapsed_seconds,
                tuple(surges),
                run.status == SimulationRunStatus.COMPLETED,
            )
        )

    loads = {store["store_id"]: store["current_load"] for store in summary.get("stores", [])}
    recorded_at = run.ended_at or run.started_at or run.created_at
    stores = []
    for index, spec in enumerate(scenario.stores):
        code, name = simulation_store_identity(index)
        stores.append(
            Store(
                id=spec.store_id,
                store_code=code,
                name=name,
                location=spec.location,
                status=StoreStatus.OPEN,
                current_load=loads.get(str(spec.store_id), 0),
                load_capacity=spec.load_capacity,
                is_simulated=True,
                created_at=run.created_at,
                updated_at=recorded_at,
            )
        )
    return SimulationMapHistory(
        run_id=run.id,
        name=scenario.name,
        status=run.status,
        recorded_at=recorded_at,
        stores=stores,
        service_areas=scenario_service_areas(scenario),
        demand_cells=cells,
        placed_order_count=sum(cell.order_count for cell in cells),
    )
