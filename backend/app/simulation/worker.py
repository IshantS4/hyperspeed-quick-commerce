import logging
from collections.abc import Callable
from dataclasses import asdict, dataclass
from datetime import datetime, timedelta
from functools import lru_cache
from threading import Event, RLock, Thread
from time import monotonic
from uuid import UUID

import httpx
from sqlalchemy import func, select, text, update
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session, sessionmaker

from app.domain.enums import (
    EtaStatus,
    OperationEvent,
    OrderStatus,
    RiderStatus,
    SimulationRunStatus,
)
from app.domain.state_machine import ACTIVE_STATUSES
from app.integrations.routing import tomtom_road_geometry
from app.metrics.kpi import delivered_outcomes
from app.models import simulation as models
from app.models.base import utc_now
from app.realtime.events import operation, queue_operation_events
from app.schemas.common import Coordinate
from app.schemas.fleet import Rider as RiderResponse
from app.schemas.fleet import Store as StoreResponse
from app.schemas.operations import (
    OperationsNotice,
    SimulationOperationsResponse,
    SimulationRiderRoadLeg,
)
from app.schemas.orders import Order as OrderResponse
from app.schemas.orders import OrderItem
from app.schemas.simulation import (
    ScheduledDisruption,
    SimulationDispatchAlert,
    SimulationLiveMetrics,
    SimulationRunActivity,
    SimulationScenario,
)
from app.services.operations import occupied_cells
from app.services.simulation import QUEUED_ACTION, read_scenario

from .analytics import build_run_activity
from .demand_map import demand_cells
from .engine import PREVIEW_LIMIT, WORKING, SimulationEngine
from .generator import SUPPORTED_ALGORITHM_VERSIONS, sku_ids
from .simulation_2_catalog import PRODUCT_NAMES

LOGGER = logging.getLogger(__name__)
PROGRESS_STEP_SECONDS = 300
POLL_SECONDS = 0.15
LOCK_KEY = "hashtext(current_database()), hashtext(current_schema() || '/simulation-worker')"


@dataclass(frozen=True)
class SimulationOrdersSnapshot:
    simulation_time: datetime
    warning_seconds: int
    orders: tuple[OrderResponse, ...]
    metrics: SimulationLiveMetrics
    dispatch_alerts: tuple[SimulationDispatchAlert, ...]
    sku_names: dict[str, str]
    rider_names: dict[UUID, str]
    stock_out_counts: dict[UUID, int]


class SimulationWorker:
    """Own queued runs in one database schema and publish atomic progress checkpoints."""

    def __init__(self, factory: sessionmaker[Session], tomtom_api_key: str = "") -> None:
        self.factory = factory
        self.tomtom_api_key = tomtom_api_key
        self.stopping = Event()
        self.wake = Event()
        self.snapshots: dict[UUID, SimulationOperationsResponse] = {}
        self.order_snapshots: dict[UUID, SimulationOrdersSnapshot] = {}
        self.snapshot_lock = RLock()
        self.current_run_id: UUID | None = None
        self.cancel_matching = Event()
        self.thread = Thread(target=self.serve, name="simulation-worker", daemon=True)

    def get_snapshot(self, run_id: UUID) -> SimulationOperationsResponse | None:
        with self.snapshot_lock:
            return self.snapshots.get(run_id)

    def get_order_snapshot(self, run_id: UUID) -> SimulationOrdersSnapshot | None:
        with self.snapshot_lock:
            return self.order_snapshots.get(run_id)

    def get_activity(
        self, run_id: UUID, scenario: SimulationScenario
    ) -> SimulationRunActivity | None:
        with self.snapshot_lock:
            operations = self.snapshots.get(run_id)
            orders = self.order_snapshots.get(run_id)
        if operations is None or orders is None:
            return None
        return build_run_activity(
            scenario,
            operations.elapsed_seconds,
            orders.orders,
            operations.stores,
            orders.stock_out_counts,
            orders.dispatch_alerts,
            started_at=orders.simulation_time - timedelta(seconds=operations.elapsed_seconds),
        )

    def request_stop(self, run_id: UUID) -> None:
        with self.snapshot_lock:
            if self.current_run_id == run_id:
                self.cancel_matching.set()
        self.wake.set()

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
                    func.split_part(models.SimulationRun.algorithm_version, "/", 1).in_(
                        SUPPORTED_ALGORITHM_VERSIONS
                    ),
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
            with self.snapshot_lock:
                self.current_run_id = run_id
                self.cancel_matching.clear()
            try:
                self.run(run_id)
            except Exception:
                LOGGER.exception("Simulation run %s failed", run_id)
                self.fail(run_id)
            finally:
                with self.snapshot_lock:
                    self.current_run_id = None
                    self.cancel_matching.clear()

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
            if run.status != SimulationRunStatus.RUNNING:
                return
            scenario = read_scenario(run)
            if scenario is None or (
                scenario.algorithm_version.split("/", 1)[0] not in SUPPORTED_ALGORITHM_VERSIONS
            ):
                raise ValueError("Unsupported scenario snapshot")
            engine = SimulationEngine(
                scenario, run_id, run.mode, started_at=run.started_at or run.created_at
            )
        with httpx.Client(timeout=2.0) as client:

            @lru_cache(maxsize=1024)
            def road_geometry(
                start_latitude: float,
                start_longitude: float,
                end_latitude: float,
                end_longitude: float,
            ) -> list[Coordinate]:
                return tomtom_road_geometry(
                    client,
                    self.tomtom_api_key,
                    Coordinate(latitude=start_latitude, longitude=start_longitude),
                    Coordinate(latitude=end_latitude, longitude=end_longitude),
                )

            self.advance_run(engine, road_geometry)

    def advance_run(
        self,
        engine: SimulationEngine,
        road_geometry: Callable[[float, float, float, float], list[Coordinate]],
    ) -> None:
        run_id = engine.run_id
        self.publish_snapshot(engine, 0)
        offset = 0
        started = monotonic()
        last_metrics = 0
        last_progress = 0
        closed_orders: dict[UUID, OrderResponse] = {}
        pace = engine.scenario.simulation_seconds_per_wall_second
        road_legs: dict[UUID, SimulationRiderRoadLeg] = {}
        while offset < engine.duration:
            if self.stopping.is_set():
                self.fail(run_id)
                return
            target = min(offset + PROGRESS_STEP_SECONDS, engine.duration)
            if pace is not None:
                target = min(target, int((monotonic() - started) * pace))
                if target <= offset and not self.cancel_matching.is_set():
                    self.stopping.wait(POLL_SECONDS)
                    continue
            with self.factory.begin() as session:
                run = session.get(models.SimulationRun, run_id, with_for_update=True)
                assert run is not None
                if run.status == SimulationRunStatus.CANCELLED:
                    if offset > last_metrics:
                        self.save_metrics(session, engine)
                    run.delivered_order_outcomes = self.order_outcomes(engine)
                    run.analytics_summary = self.final_activity(engine)
                    return
                if run.status != SimulationRunStatus.RUNNING:
                    return
                if target <= offset:
                    continue
                self.read_live_events(session, engine)
                completed = target == engine.duration
                engine.advance(target, inclusive=completed)
                run.elapsed_seconds = target
                run.progress_percent = 100 * target / engine.duration
                run.routing_mode = engine.routing_mode
                if engine.dispatch_sample:
                    run.dispatch_sample = engine.dispatch_sample.model_dump(mode="json")
                messages = self.persist_adaptations(session, engine)
                progress_interval = max(15, pace) if pace else PROGRESS_STEP_SECONDS
                if completed or target - last_progress >= progress_interval:
                    last_progress = target
                    messages.append(
                        operation(
                            OperationEvent.SIMULATION_PROGRESS_UPDATED,
                            run_id=run_id,
                            progress_percent=run.progress_percent,
                            elapsed_seconds=target,
                        )
                    )
                if completed or target - last_metrics >= PROGRESS_STEP_SECONDS:
                    metrics = self.save_metrics(session, engine)
                    last_metrics = target
                    messages.append(
                        operation(
                            OperationEvent.SIMULATION_METRICS_UPDATED,
                            run_id=run_id,
                            recorded_at=metrics.recorded_at.isoformat(),
                        )
                    )
                if completed:
                    run.delivered_order_outcomes = self.order_outcomes(engine)
                    run.analytics_summary = self.final_activity(engine)
                    run.status = SimulationRunStatus.COMPLETED
                    now = utc_now()
                    run.ended_at = max(now, run.started_at or now)
                    messages.append(
                        operation(
                            OperationEvent.SIMULATION_COMPLETED, run_id=run_id, status=run.status
                        )
                    )
                queue_operation_events(session, messages)
            if not completed and pace is not None and self.tomtom_api_key:
                matching_started = monotonic()
                for rider_id, trip in engine.trips.items():
                    if self.cancel_matching.is_set():
                        break
                    leg_id = f"{trip.dispatch.route.id}/{trip.index}"
                    existing = road_legs.get(rider_id)
                    if existing is None or existing.leg_id != leg_id:
                        origin = (
                            existing.geometry[-1]
                            if existing and existing.geometry
                            else trip.leg_origin or trip.location
                        )
                        destination = trip.stop.location
                        geometry = road_geometry(
                            origin.latitude,
                            origin.longitude,
                            destination.latitude,
                            destination.longitude,
                        )
                        existing = SimulationRiderRoadLeg(
                            leg_id=leg_id,
                            geometry=geometry,
                            progress_percent=0,
                        )
                        road_legs[rider_id] = existing
                    existing.progress_percent = 100 * trip.leg_progress_at(engine.now)
                started += monotonic() - matching_started
            # A completed rider stays at the last verified road location.
            for rider_id in road_legs.keys() - engine.trips.keys():
                road_legs[rider_id].progress_percent = 100
            self.publish_snapshot(engine, target, road_legs, closed_orders)
            offset = target
            if pace is not None and not completed:
                self.stopping.wait(POLL_SECONDS)

    @staticmethod
    def save_metrics(session: Session, engine: SimulationEngine) -> models.KpiSnapshot:
        metrics = models.KpiSnapshot(
            **engine.kpis().model_dump(
                exclude={"average_delivery_time_minutes", "eta_mae_minutes", "total_distance_km"}
            ),
            run_id=engine.run_id,
        )
        session.add(metrics)
        return metrics

    @staticmethod
    def order_outcomes(engine: SimulationEngine) -> dict[str, dict]:
        return {
            key: asdict(value)
            for key, value in delivered_outcomes(engine.placed.values(), engine.first_etas).items()
        }

    @staticmethod
    def final_activity(engine: SimulationEngine) -> dict:
        inventory = engine.available_stock()
        report = build_run_activity(
            engine.scenario,
            int(engine.now),
            engine.placed.values(),
            engine.data.stores.values(),
            {
                store_id: sum(quantity == 0 for quantity in stock.values())
                for store_id, stock in inventory.items()
            },
            engine.overflow.alerts if engine.overflow else (),
            started_at=engine.started_at,
        )
        report.demand_cells = demand_cells(engine.grid, engine.demand_counts)
        if engine.overflow:
            report.final_store_inventory = inventory
        return report.model_dump(mode="json")

    def publish_snapshot(
        self,
        engine: SimulationEngine,
        elapsed_seconds: int,
        road_legs: dict[UUID, SimulationRiderRoadLeg] | None = None,
        closed_orders: dict[UUID, OrderResponse] | None = None,
    ) -> None:
        stores = [
            StoreResponse(
                id=store.id,
                store_code=store.store_code,
                name=store.name,
                location=Coordinate.model_validate(store.location),
                status=store.status,
                current_load=store.current_load,
                load_capacity=store.load_capacity,
                created_at=utc_now(),
                updated_at=utc_now(),
                is_simulated=store.is_simulated,
            )
            for store in engine.data.stores.values()
        ]
        riders: list[RiderResponse] = []
        for rider in engine.data.riders.values():
            location = Coordinate.model_validate(rider.current_location)
            riders.append(
                RiderResponse(
                    id=rider.id,
                    rider_code=rider.rider_code,
                    name=rider.name,
                    status=rider.status,
                    current_location=location,
                    heading_degrees=rider.heading_degrees,
                    current_order_count=rider.current_order_count,
                    max_order_capacity=rider.max_order_capacity,
                    on_shift_since=rider.on_shift_since,
                    break_due_at=rider.break_due_at,
                    workload_seconds_today=rider.workload_seconds_today,
                    is_simulated=rider.is_simulated,
                )
            )
        orders = []
        order_rows = []
        if closed_orders is None:
            closed_orders = {}
        simulation_time = engine.timestamp(engine.now)
        for order in engine.placed.values():
            if order.id in closed_orders:
                order_rows.append(closed_orders[order.id])
                continue
            active = order.status in ACTIVE_STATUSES
            eta_at = engine.first_etas.get(order.id) if active else None
            eta_seconds = (
                max(0.0, (eta_at - simulation_time).total_seconds()) if eta_at is not None else None
            )
            row = OrderResponse(
                id=order.id,
                order_code=order.order_code,
                status=order.status,
                priority=order.priority,
                customer_location=Coordinate.model_validate(order.customer_location),
                delivery_address_label=order.delivery_address_label,
                items=[
                    OrderItem.model_validate(item, from_attributes=True) for item in order.items
                ],
                placed_at=order.placed_at,
                sla_deadline_at=order.sla_deadline_at,
                assigned_store_id=order.assigned_store_id,
                assigned_rider_id=order.assigned_rider_id,
                batch_id=order.batch_id,
                route_plan_id=order.route_plan_id,
                predicted_eta_at=eta_at,
                eta_seconds=eta_seconds,
                eta_status=(
                    EtaStatus.AVAILABLE
                    if eta_at is not None
                    else EtaStatus.PENDING
                    if active
                    else EtaStatus.UNAVAILABLE
                ),
                delivered_at=order.delivered_at,
                is_simulated=order.is_simulated,
            )
            order_rows.append(row)
            if active:
                orders.append(row)
            else:
                closed_orders[order.id] = row
        orders_by_store: dict[UUID, list[UUID]] = {}
        for order in orders:
            owner = engine.service_area_owners.get(order.id)
            if owner is not None:
                orders_by_store.setdefault(owner, []).append(order.id)
        service_areas = [
            area.model_copy(update={"order_ids": orders_by_store.get(area.store_id, [])})
            for area in engine.service_areas
        ]
        routes = [trip.dispatch.route for trip in engine.trips.values()]
        dispatch_alerts = list(engine.overflow.alerts) if engine.overflow else []
        sku_names = (
            {sku: PRODUCT_NAMES[sku] for sku in sku_ids(engine.scenario.sku_count)}
            if engine.overflow
            else {}
        )
        current_stock = engine.available_stock()
        snapshot = SimulationOperationsResponse(
            run_id=engine.run_id,
            elapsed_seconds=elapsed_seconds,
            rider_road_legs={
                rider_id: leg.model_copy() for rider_id, leg in (road_legs or {}).items()
            },
            progress_percent=100 * elapsed_seconds / engine.duration,
            stores=stores,
            riders=riders,
            orders=orders,
            routes=routes,
            service_areas=service_areas,
            dispatch_alerts=dispatch_alerts,
            sku_names=sku_names,
            store_inventory=current_stock if sku_names else {},
            initial_store_inventory={
                store.store_id: store.inventory for store in engine.scenario.stores
            }
            if sku_names
            else {},
            demand_cells=demand_cells(engine.grid, engine.demand_counts),
            geo_grid_cells=occupied_cells(
                stores,
                riders,
                orders,
                engine.scenario.optimization_config.geo_grid_cell_size_meters,
            ),
            last_updated_at=utc_now(),
            data_mode="simulation",
        )
        prior = self.get_order_snapshot(engine.run_id)
        delivered_count = sum(row.status == OrderStatus.DELIVERED for row in closed_orders.values())
        delivery = (
            prior.metrics
            if prior is not None and prior.metrics.delivered_order_count == delivered_count
            else engine.kpis()
            if delivered_count
            else None
        )
        busy_count = sum(rider.status in WORKING for rider in riders)
        available_count = sum(rider.status == RiderStatus.AVAILABLE for rider in riders)
        working_fleet = busy_count + available_count
        metrics = SimulationLiveMetrics(
            active_order_count=len(orders),
            pending_order_count=len(engine.pending),
            busy_rider_count=busy_count,
            available_rider_count=available_count,
            on_break_rider_count=sum(rider.status == RiderStatus.ON_BREAK for rider in riders),
            offline_rider_count=sum(rider.status == RiderStatus.OFFLINE for rider in riders),
            rider_utilization_percent=100 * busy_count / working_fleet if working_fleet else None,
            delivered_order_count=delivered_count,
            delayed_order_count=delivery.delayed_order_count if delivery else 0,
            average_delivery_time_seconds=(
                delivery.average_delivery_time_seconds if delivery else None
            ),
            on_time_delivery_percent=delivery.on_time_delivery_percent if delivery else None,
        )
        order_snapshot = SimulationOrdersSnapshot(
            simulation_time,
            engine.settings.sla_at_risk_window_seconds,
            tuple(reversed(order_rows)),
            metrics,
            tuple(dispatch_alerts),
            sku_names,
            {rider.id: rider.name for rider in riders} if sku_names else {},
            {
                store_id: sum(quantity == 0 for quantity in stock.values())
                for store_id, stock in current_stock.items()
            },
        )
        with self.snapshot_lock:
            self.snapshots[engine.run_id] = snapshot
            self.order_snapshots[engine.run_id] = order_snapshot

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
