from datetime import datetime
from uuid import UUID, uuid4

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.api.v1.params import PaginationParams
from app.core.config import Settings
from app.domain.enums import DispatchMode, OperationEvent, SimulationRunStatus
from app.metrics.kpi import DeliveredOutcome, matched_delivery_comparison, percentage_deltas
from app.models import simulation as models
from app.models.base import utc_now
from app.realtime.events import operation, queue_operation_events
from app.schemas import simulation as schemas
from app.schemas.common import PaginationEnvelope
from app.simulation.engine import timestamp
from app.simulation.generator import (
    create_scenario,
    disruption_key,
    normalize_disruption,
    validate_disruption,
)

QUEUED_ACTION = "Queued for application."


class SimulationConflict(ValueError):
    pass


def read_run(session: Session, run_id: UUID, *, lock: bool = False) -> models.SimulationRun:
    run = session.get(models.SimulationRun, run_id, with_for_update=lock)
    if run is None:
        raise LookupError("Simulation run does not exist")
    return run


def read_scenario(run: models.SimulationRun) -> schemas.SimulationScenario | None:
    if "algorithm_version" not in run.scenario_config_snapshot:
        return None
    return schemas.SimulationScenario.model_validate(run.scenario_config_snapshot)


def latest_metrics(session: Session, run_ids: list[UUID]) -> dict[UUID, schemas.KpiSnapshot]:
    if not run_ids:
        return {}
    model = models.KpiSnapshot
    ranked = (
        select(
            model.id,
            func.row_number()
            .over(partition_by=model.run_id, order_by=(model.recorded_at.desc(), model.id.desc()))
            .label("rank"),
        )
        .where(model.run_id.in_(run_ids))
        .subquery()
    )
    query = select(model).join(ranked, ranked.c.id == model.id).where(ranked.c.rank == 1)
    return {row.run_id: kpi_response(row) for row in session.scalars(query)}


def kpi_response(row: models.KpiSnapshot) -> schemas.KpiSnapshot:
    return schemas.KpiSnapshot.model_validate(row, from_attributes=True)


def disruption_response(row: models.DisruptionEvent) -> schemas.DisruptionEvent:
    return schemas.DisruptionEvent.model_validate(row, from_attributes=True)


def run_response(
    row: models.SimulationRun,
    summary: schemas.KpiSnapshot | None = None,
    disruptions: list[schemas.DisruptionEvent] | None = None,
) -> schemas.SimulationRun:
    return schemas.SimulationRun(
        id=row.id,
        scenario=read_scenario(row),
        status=row.status,
        mode=row.mode,
        algorithm_version=row.algorithm_version,
        routing_mode=row.routing_mode,
        created_at=row.created_at,
        started_at=row.started_at,
        ended_at=row.ended_at,
        progress_percent=row.progress_percent,
        kpi_summary=summary,
        elapsed_seconds=row.elapsed_seconds,
        disruptions=disruptions or [],
        dispatch_sample=schemas.SimulationDispatch.model_validate(row.dispatch_sample)
        if row.dispatch_sample
        else None,
    )


def disruption_history(
    session: Session, run_id: UUID, started_at: datetime | None = None
) -> list[schemas.DisruptionEvent]:
    events = [
        disruption_response(row)
        for row in session.scalars(
            select(models.DisruptionEvent)
            .where(models.DisruptionEvent.run_id == run_id)
            .order_by(models.DisruptionEvent.starts_at_seconds, models.DisruptionEvent.id)
        )
    ]
    if started_at:
        shift = started_at - timestamp(0)
        for event in events:
            if event.occurred_at == timestamp(event.starts_at_seconds):
                event.occurred_at += shift
                for entry in event.adaptations:
                    entry.occurred_at += shift
    return events


def create_run(
    session: Session,
    request: schemas.SimulationCreateRequest,
    mode: DispatchMode,
    settings: Settings,
) -> schemas.SimulationRun:
    scenario = create_scenario(request, settings, uuid4())
    snapshot = scenario.model_dump(mode="json")
    session.add(
        models.SimulationScenario(
            id=scenario.scenario_id,
            name=scenario.name,
            description=scenario.description,
            random_seed=scenario.random_seed,
            config_version=scenario.config_version,
            algorithm_version=scenario.algorithm_version,
            config_snapshot=snapshot,
        )
    )
    session.flush()
    run = models.SimulationRun(
        scenario_id=scenario.scenario_id,
        status=SimulationRunStatus.QUEUED,
        mode=mode,
        algorithm_version=scenario.algorithm_version,
        random_seed=scenario.random_seed,
        scenario_config_snapshot=snapshot,
    )
    session.add(run)
    session.flush()
    return run_response(run)


def list_runs(
    session: Session, pagination: PaginationParams, status: SimulationRunStatus | None
) -> PaginationEnvelope[schemas.SimulationRun]:
    statement = select(models.SimulationRun)
    if status is not None:
        statement = statement.where(models.SimulationRun.status == status)
    total = session.scalar(select(func.count()).select_from(statement.subquery()))
    rows = list(
        session.scalars(
            statement.order_by(
                models.SimulationRun.created_at.desc(), models.SimulationRun.id.desc()
            )
            .offset((pagination.page - 1) * pagination.page_size)
            .limit(pagination.page_size)
        )
    )
    summaries = latest_metrics(session, [row.id for row in rows])
    return PaginationEnvelope(
        items=[run_response(row, summaries.get(row.id)) for row in rows],
        total=total or 0,
        page=pagination.page,
        page_size=pagination.page_size,
    )


def get_run(session: Session, run_id: UUID) -> schemas.SimulationRun:
    run = read_run(session, run_id)
    return run_response(
        run,
        latest_metrics(session, [run_id]).get(run_id),
        disruption_history(session, run_id, run.started_at),
    )


def stop_run(session: Session, run_id: UUID) -> schemas.SimulationRun:
    run = read_run(session, run_id, lock=True)
    if run.status not in (
        SimulationRunStatus.QUEUED,
        SimulationRunStatus.RUNNING,
        SimulationRunStatus.CANCELLED,
    ):
        raise SimulationConflict("Only a queued or running simulation can be stopped")
    if run.status != SimulationRunStatus.CANCELLED:
        run.status = SimulationRunStatus.CANCELLED
        now = utc_now()
        run.ended_at = max(now, run.started_at or now)
        queue_operation_events(
            session,
            [operation(OperationEvent.SIMULATION_COMPLETED, run_id=run_id, status=run.status)],
        )
        session.flush()
    return run_response(
        run,
        latest_metrics(session, [run_id]).get(run_id),
        disruption_history(session, run_id, run.started_at),
    )


def get_metrics(
    session: Session, run_id: UUID, pagination: PaginationParams
) -> PaginationEnvelope[schemas.KpiSnapshot]:
    read_run(session, run_id)
    model = models.KpiSnapshot
    statement = select(model).where(model.run_id == run_id)
    total = session.scalar(select(func.count()).select_from(statement.subquery()))
    rows = session.scalars(
        statement.order_by(model.recorded_at, model.id)
        .offset((pagination.page - 1) * pagination.page_size)
        .limit(pagination.page_size)
    )
    return PaginationEnvelope(
        items=[kpi_response(row) for row in rows],
        total=total or 0,
        page=pagination.page,
        page_size=pagination.page_size,
    )


def inject(
    session: Session, run_id: UUID, request: schemas.DisruptionRequest
) -> schemas.DisruptionEvent:
    run = read_run(session, run_id, lock=True)
    scenario = read_scenario(run)
    if run.status != SimulationRunStatus.RUNNING or scenario is None:
        raise SimulationConflict("Disruptions require an active simulation run")
    if scenario.preset == "simulation_2" and request.disruption_type.value == "demand_surge":
        raise SimulationConflict("Simulation 2 is fixed at 20 orders")
    config = normalize_disruption(request, run.elapsed_seconds)
    validate_disruption(config, scenario)
    event = models.DisruptionEvent(
        **config.model_dump(),
        run_id=run_id,
        occurred_at=timestamp(config.starts_at_seconds, run.started_at or run.created_at),
        trigger="live",
        action_taken=QUEUED_ACTION,
        adaptations=[],
    )
    session.add(event)
    session.flush()
    response = disruption_response(event)
    queue_operation_events(
        session,
        [
            operation(
                OperationEvent.SIMULATION_DISRUPTION_TRIGGERED,
                run_id=run_id,
                id=event.id,
                disruption_type=event.disruption_type,
                trigger=event.trigger,
            )
        ],
    )
    return response


def effective_input(session: Session, run: models.SimulationRun) -> dict:
    scenario = read_scenario(run)
    if scenario is None:
        raise SimulationConflict("The run has no reproducible scenario snapshot")
    comparison = scenario.model_dump(
        exclude={
            "scenario_id",
            "name",
            "description",
            "simulation_seconds_per_wall_second",
            "disruptions",
        }
    )
    events = list(scenario.disruptions)
    for event in disruption_history(session, run.id):
        if event.trigger == "live":
            events.append(normalize_disruption(event, event.starts_at_seconds))
    comparison["disruptions"] = sorted(events, key=disruption_key)
    return comparison


def compare(
    session: Session, baseline_id: UUID, optimized_id: UUID
) -> schemas.AnalyticsComparisonResponse:
    baseline = read_run(session, baseline_id)
    optimized = read_run(session, optimized_id)
    if (
        baseline.mode != DispatchMode.BASELINE
        or optimized.mode != DispatchMode.OPTIMIZED
        or baseline.status != SimulationRunStatus.COMPLETED
        or optimized.status != SimulationRunStatus.COMPLETED
        or baseline.algorithm_version != optimized.algorithm_version
        or effective_input(session, baseline) != effective_input(session, optimized)
    ):
        raise SimulationConflict("Comparison requires completed policies with identical inputs")
    scenario = read_scenario(optimized)
    if scenario is not None and scenario.preset == "simulation_2":
        raise SimulationConflict("Simulation 2 uses the same overflow policy for both modes")
    metrics = latest_metrics(session, [baseline_id, optimized_id])
    if baseline_id not in metrics or optimized_id not in metrics:
        raise SimulationConflict("Both runs must have final metrics")
    before, after = metrics[baseline_id], metrics[optimized_id]
    matched = None
    if (
        baseline.delivered_order_outcomes is not None
        and optimized.delivered_order_outcomes is not None
    ):
        matched = matched_delivery_comparison(
            {
                key: DeliveredOutcome(**value)
                for key, value in baseline.delivered_order_outcomes.items()
            },
            {
                key: DeliveredOutcome(**value)
                for key, value in optimized.delivered_order_outcomes.items()
            },
        )
    return schemas.AnalyticsComparisonResponse(
        baseline_run_id=baseline_id,
        optimized_run_id=optimized_id,
        baseline=before,
        optimized=after,
        delta_percent=percentage_deltas(before, after),
        matched_deliveries=matched,
    )


def find_comparison(session: Session, run_id: UUID) -> schemas.AnalyticsComparisonResponse | None:
    run = read_run(session, run_id)
    scenario = read_scenario(run)
    if (
        run.status != SimulationRunStatus.COMPLETED
        or scenario is None
        or scenario.preset == "simulation_2"
    ):
        return None
    mode = DispatchMode.OPTIMIZED if run.mode == DispatchMode.BASELINE else DispatchMode.BASELINE
    candidates = session.scalars(
        select(models.SimulationRun)
        .where(
            models.SimulationRun.mode == mode,
            models.SimulationRun.status == SimulationRunStatus.COMPLETED,
            models.SimulationRun.algorithm_version == run.algorithm_version,
            models.SimulationRun.random_seed == run.random_seed,
        )
        .order_by(models.SimulationRun.created_at.desc(), models.SimulationRun.id.desc())
    )
    for candidate in candidates:
        baseline, optimized = (
            (candidate, run) if mode == DispatchMode.BASELINE else (run, candidate)
        )
        try:
            return compare(session, baseline.id, optimized.id)
        except SimulationConflict:
            continue
    return None
