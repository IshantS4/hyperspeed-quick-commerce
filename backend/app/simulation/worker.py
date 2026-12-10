import logging
from dataclasses import asdict
from threading import Event, Thread
from time import monotonic
from uuid import UUID

from sqlalchemy import select, text, update
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session, sessionmaker

from app.domain.enums import OperationEvent, SimulationRunStatus
from app.metrics.kpi import delivered_outcomes
from app.models import simulation as models
from app.models.base import utc_now
from app.realtime.events import operation, queue_operation_events
from app.schemas.operations import OperationsNotice
from app.schemas.simulation import ScheduledDisruption
from app.services.simulation import QUEUED_ACTION, read_scenario

from .engine import PREVIEW_LIMIT, SimulationEngine
from .generator import ALGORITHM_VERSION

LOGGER = logging.getLogger(__name__)
PROGRESS_STEP_SECONDS = 300
POLL_SECONDS = 0.15
LOCK_KEY = "hashtext(current_database()), hashtext(current_schema() || '/simulation-worker')"


class SimulationWorker:
    """Own queued runs in one database schema and publish atomic progress checkpoints."""

    def __init__(self, factory: sessionmaker[Session]) -> None:
        self.factory = factory
        self.stopping = Event()
        self.wake = Event()
        self.thread = Thread(target=self.serve, name="simulation-worker", daemon=True)

    def start(self) -> None:
        self.thread.start()

    def stop(self) -> None:
        self.stopping.set()
        self.wake.set()
        self.thread.join()

    def serve(self) -> None:
        while not self.stopping.is_set():
            try:
                with (
                    self.factory.kw["bind"]
                    .connect()
                    .execution_options(isolation_level="AUTOCOMMIT") as lease
                ):
                    if lease.scalar(text(f"SELECT pg_try_advisory_lock({LOCK_KEY})")):
                        try:
                            self.serve_queue()
                        finally:
                            lease.execute(text(f"SELECT pg_advisory_unlock({LOCK_KEY})"))
            except SQLAlchemyError:
                LOGGER.warning("Simulation worker is waiting for its PostgreSQL schema")
            self.stopping.wait(1)

    def serve_queue(self) -> None:
        with self.factory.begin() as session:
            # An earlier owner has exited. Preserve its partial results as failed run history.
            session.execute(
                update(models.SimulationRun)
                .where(
                    models.SimulationRun.status == SimulationRunStatus.RUNNING,
                    models.SimulationRun.algorithm_version.startswith(f"{ALGORITHM_VERSION}/"),
                )
                .values(status=SimulationRunStatus.FAILED, ended_at=utc_now())
            )
        while not self.stopping.is_set():
            with self.factory.begin() as session:
                run = session.scalar(
                    select(models.SimulationRun)
                    .where(models.SimulationRun.status == SimulationRunStatus.QUEUED)
                    .order_by(models.SimulationRun.created_at, models.SimulationRun.id)
                    .limit(1)
                    .with_for_update(skip_locked=True)
                )
                if run is not None:
                    run.status = SimulationRunStatus.RUNNING
                    run.started_at = utc_now()
                    queue_operation_events(
                        session,
                        [
                            operation(
                                OperationEvent.SIMULATION_STARTED, run_id=run.id, status=run.status
                            )
                        ],
                    )
                    run_id = run.id
                else:
                    run_id = None
            if run_id is None:
                self.wake.wait(POLL_SECONDS)
                self.wake.clear()
                continue
            try:
                self.run(run_id)
            except Exception:
                LOGGER.exception("Simulation run %s failed", run_id)
                self.fail(run_id)

    def fail(self, run_id: UUID) -> None:
        with self.factory.begin() as session:
            run = session.get(models.SimulationRun, run_id, with_for_update=True)
            if run is not None and run.status == SimulationRunStatus.RUNNING:
                run.status = SimulationRunStatus.FAILED
                run.ended_at = utc_now()
                queue_operation_events(
                    session,
                    [
                        operation(
                            OperationEvent.SIMULATION_COMPLETED, run_id=run.id, status=run.status
                        )
                    ],
                )

    def run(self, run_id: UUID) -> None:
        with self.factory() as session:
            run = session.get(models.SimulationRun, run_id)
            assert run is not None
            scenario = read_scenario(run)
            if scenario is None or not scenario.algorithm_version.startswith(
                f"{ALGORITHM_VERSION}/"
            ):
                raise ValueError("Unsupported scenario snapshot")
            engine = SimulationEngine(scenario, run_id, run.mode)
        offset = 0
        started = monotonic()
        last_metrics = 0
        pace = scenario.simulation_seconds_per_wall_second
        while offset < engine.duration:
            if self.stopping.is_set():
                self.fail(run_id)
                return
            target = min(offset + PROGRESS_STEP_SECONDS, engine.duration)
            if pace is not None:
                target = min(target, int((monotonic() - started) * pace))
                if target <= offset:
                    self.stopping.wait(POLL_SECONDS)
                    continue
            with self.factory.begin() as session:
                run = session.get(models.SimulationRun, run_id, with_for_update=True)
                assert run is not None
                if run.status != SimulationRunStatus.RUNNING:
                    return
                self.read_live_events(session, engine)
                completed = target == engine.duration
                engine.advance(target, inclusive=completed)
                run.elapsed_seconds = target
                run.progress_percent = 100 * target / engine.duration
                run.routing_mode = engine.routing_mode
                if engine.dispatch_sample:
                    run.dispatch_sample = engine.dispatch_sample.model_dump(mode="json")
                messages = self.persist_adaptations(session, engine)
                if completed or target - last_metrics >= PROGRESS_STEP_SECONDS:
                    metrics = engine.kpis()
                    session.add(
                        models.KpiSnapshot(
                            **metrics.model_dump(
                                exclude={
                                    "average_delivery_time_minutes",
                                    "eta_mae_minutes",
                                    "total_distance_km",
                                }
                            ),
                            run_id=run_id,
                        )
                    )
                    last_metrics = target
                    messages.extend(
                        (
                            operation(
                                OperationEvent.SIMULATION_PROGRESS_UPDATED,
                                run_id=run_id,
                                progress_percent=run.progress_percent,
                                elapsed_seconds=target,
                            ),
                            operation(
                                OperationEvent.SIMULATION_METRICS_UPDATED,
                                run_id=run_id,
                                recorded_at=metrics.recorded_at.isoformat(),
                            ),
                        )
                    )
                if completed:
                    run.delivered_order_outcomes = {
                        key: asdict(value)
                        for key, value in delivered_outcomes(
                            engine.placed.values(), engine.first_etas
                        ).items()
                    }
                    run.status = SimulationRunStatus.COMPLETED
                    now = utc_now()
                    run.ended_at = max(now, run.started_at or now)
                    messages.append(
                        operation(
                            OperationEvent.SIMULATION_COMPLETED, run_id=run_id, status=run.status
                        )
                    )
                queue_operation_events(session, messages)
            offset = target
            if pace is not None and not completed:
                self.stopping.wait(POLL_SECONDS)

    @staticmethod
    def read_live_events(session: Session, engine: SimulationEngine) -> None:
        rows = session.scalars(
            select(models.DisruptionEvent)
            .where(
                models.DisruptionEvent.run_id == engine.run_id,
                models.DisruptionEvent.trigger == "live",
                models.DisruptionEvent.action_taken == QUEUED_ACTION,
            )
            .order_by(models.DisruptionEvent.occurred_at, models.DisruptionEvent.id)
        )
        for row in rows:
            config = ScheduledDisruption.model_validate(
                {field: getattr(row, field) for field in ScheduledDisruption.model_fields}
            )
            engine.schedule_disruption(config, row.id, row.trigger)

    @staticmethod
    def persist_adaptations(session: Session, engine: SimulationEngine) -> list[OperationsNotice]:
        messages = []
        for event_id in sorted(engine.changed_disruptions):
            event = engine.events_by_id[event_id]
            row = session.get(models.DisruptionEvent, event_id)
            data = event.model_dump(mode="json", include={"adaptations", "action_taken"})
            if row is None:
                columns = event.model_dump(exclude={"adaptations", "action_taken"})
                session.add(models.DisruptionEvent(**columns, **data))
            else:
                row.adaptations = data["adaptations"]
                row.action_taken = event.action_taken
            messages.append(
                operation(
                    OperationEvent.SIMULATION_DISRUPTION_TRIGGERED,
                    run_id=engine.run_id,
                    id=event.id,
                    disruption_type=event.disruption_type,
                    trigger=event.trigger,
                )
            )
        messages.extend(
            operation(OperationEvent.ROUTE_UPDATED, run_id=engine.run_id, route_plan_id=route_id)
            for route_id in sorted(engine.refreshed_routes)[:PREVIEW_LIMIT]
        )
        messages.extend(
            operation(OperationEvent.ORDER_ETA_UPDATED, run_id=engine.run_id, order_id=order_id)
            for order_id in sorted(engine.refreshed_orders)[:PREVIEW_LIMIT]
        )
        engine.changed_disruptions.clear()
        engine.refreshed_routes.clear()
        engine.refreshed_orders.clear()
        return messages
