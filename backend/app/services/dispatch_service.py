from collections import defaultdict
from collections.abc import Callable, Iterable
from contextlib import ExitStack
from dataclasses import dataclass, field
from datetime import datetime
from time import perf_counter
from uuid import UUID

import httpx
from redis import Redis
from redis.backoff import NoBackoff
from redis.retry import Retry
from sqlalchemy.orm import Session

from app.core.config import Settings
from app.domain.enums import DispatchMode, HealthStatus, OrderStatus, SolverStatus
from app.integrations.routing import RoutingProvider, routing_provider
from app.models import DispatchPlan as PlanRecord
from app.models import Order, Store
from app.models.base import utc_now
from app.models.simulation import SimulationRun
from app.optimization.batching import BatchTask, batch_orders
from app.optimization.config import OptimizationConfig
from app.optimization.geo_grid import GeoGridIndex, RedisGeoGridAdapter
from app.optimization.rider_matching import RiderOption, match_riders, rider_option
from app.optimization.route_planner import picking_time, plan_route
from app.optimization.store_scoring import score_store, stock_coverage_ratio, store_rejections
from app.realtime.dispatch_events import queue_dispatch_events
from app.schemas.common import Coordinate, DecisionReason
from app.schemas.dispatch import (
    DispatchDiagnostics,
    DispatchOptimizeRequest,
    DispatchPlan,
    RoutePlan,
    StoreScore,
    UnassignedOrder,
)
from app.schemas.orders import EtaPrediction

from .dispatch_persistence import persist_assignment, plan_response, stock_for
from .dispatch_snapshot import (
    RESERVED_DISPATCH_STATES,
    DispatchSnapshot,
    active_rain_multiplier,
    load_snapshot,
)

REJECTION_MESSAGES = {
    "STORE_LOAD_LIMIT": "Store has insufficient order capacity.",
    "INSUFFICIENT_STOCK": "Store has insufficient stock for all requested SKUs.",
    "ORDER_STORE_MISMATCH": "The order cannot change its reserved store.",
    "ORDER_NOT_DISPATCHABLE": "Order is no longer awaiting dispatch.",
    "RIDER_UNAVAILABLE": "Candidate rider is unavailable.",
    "RIDER_CAPACITY_LIMIT": "Candidate rider has insufficient remaining order capacity.",
    "RIDER_SAFETY_LIMIT": "Candidate rider would exceed shift, break or workload limits.",
    "ORDER_SLA_LIMIT": "Estimated delivery would exceed the order deadline.",
    "BATCH_SLA_LIMIT": "Estimated batch completion would exceed the earliest member deadline.",
    "BATCH_ROUTE_LIMIT": "Estimated batch exceeds its route limits.",
    "NO_FEASIBLE_STORE": "No eligible store was found in the candidate search.",
    "NO_FEASIBLE_RIDER": "No feasible rider was allocated within the candidate search.",
}


class SimulationRunNotFound(LookupError):
    pass


@dataclass
class CandidateStore:
    store: Store
    score: StoreScore
    search_radius_meters: int


@dataclass
class CandidateRiders:
    options: list[RiderOption]
    reasons: dict[str, DecisionReason]
    search_radius_meters: int


@dataclass
class DispatchCycle:
    snapshot: DispatchSnapshot
    grid: GeoGridIndex
    routing: RoutingProvider
    config: OptimizationConfig
    mode: DispatchMode
    now: datetime
    reasons: dict[UUID, dict[str, DecisionReason]] = field(
        default_factory=lambda: defaultdict(dict)
    )

    required_store_by_order: dict[UUID, UUID | None] = field(default_factory=dict)

    def store_can_serve(self, store_id: UUID, order: Order) -> bool:
        return self.required_store_by_order.get(order.id, store_id) == store_id

    def reject(self, orders: Iterable[Order], code: str) -> None:
        for order in orders:
            self.reasons[order.id][code] = DecisionReason(
                code=code, message=REJECTION_MESSAGES[code]
            )

    def find_stores(
        self,
        order: Order,
        provisional_load: dict[UUID, int],
        provisional_stock: dict[UUID, dict[str, int]],
    ) -> list[CandidateStore]:
        location = Coordinate.model_validate(order.customer_location)
        settings = self.config.settings
        if order.sla_deadline_at <= self.now:
            self.reject((order,), "ORDER_SLA_LIMIT")
            return []
        held = order.status in RESERVED_DISPATCH_STATES
        resources: dict[UUID, tuple[dict[str, int], int]] = {}

        def eligible(store_id: UUID) -> bool:
            if not self.store_can_serve(store_id, order):
                return False
            store = self.snapshot.stores[store_id]
            if store.is_simulated != order.is_simulated or (
                held and order.assigned_store_id != store_id
            ):
                return False
            stock = stock_for(self.snapshot, store, held=held)
            load = (
                store.current_load - 1
                if held
                else (store.current_load + provisional_load.get(store_id, 0))
            )
            if load < 0:
                self.reject((order,), "STORE_LOAD_LIMIT")
                return False
            if not held:
                for sku, quantity in provisional_stock.get(store_id, {}).items():
                    stock[sku] -= quantity
            rejected = store_rejections(store, stock_coverage_ratio(order, stock), load)
            for reason in rejected:
                self.reasons[order.id][reason.code] = reason
            if not rejected:
                resources[store_id] = stock, load
            return not rejected

        found = self.grid.search(
            "store",
            location,
            max_rings=settings.geo_grid_max_search_rings,
            limit=settings.geo_grid_candidate_limit,
            eligible=eligible,
        )
        self.reasons[order.id]["STORE_SEARCH_RADIUS"] = DecisionReason(
            code="STORE_SEARCH_RADIUS",
            message="Store grid search radius in meters.",
            value=found.search_radius_meters,
        )
        candidates = []
        for store_id in found.entity_ids:
            store = self.snapshot.stores[store_id]
            stock, load = resources[store_id]
            score = score_store(
                store,
                order,
                stock,
                load,
                self.routing,
                self.now,
                self.config,
                picking_seconds=picking_time((order,), self.config),
            )
            candidates.append(CandidateStore(store, score, found.search_radius_meters))
        if not candidates:
            self.reject((order,), "NO_FEASIBLE_STORE")
        else:
            self.reasons[order.id].pop("NO_FEASIBLE_STORE", None)
        return sorted(
            candidates,
            key=lambda item: (
                item.score.estimated_distance_meters
                if self.mode == DispatchMode.BASELINE
                else item.score.score,
                item.store.id,
            ),
        )

    def find_riders(self, task: BatchTask, *, limit: int | None = None) -> CandidateRiders:
        settings = self.config.settings
        location = Coordinate.model_validate(task.store.location)
        updates: dict[str, DecisionReason] = {}
        feasible: dict[UUID, RiderOption] = {}

        def eligible(rider_id: UUID) -> bool:
            rider = self.snapshot.riders[rider_id]
            if rider.is_simulated != task.store.is_simulated:
                return False
            option = rider_option(task, rider, self.routing, self.config, self.now)
            if isinstance(option, str):
                updates[option] = DecisionReason(code=option, message=REJECTION_MESSAGES[option])
                return False
            feasible[rider_id] = option
            return True

        found = self.grid.search(
            "rider",
            location,
            max_rings=settings.geo_grid_max_search_rings,
            limit=limit or settings.geo_grid_candidate_limit,
            eligible=eligible,
        )
        return CandidateRiders(
            [feasible[rider_id] for rider_id in found.entity_ids],
            updates,
            found.search_radius_meters,
        )

    def record_rider_search(self, task: BatchTask, found: CandidateRiders) -> None:
        for order in task.orders:
            self.reasons[order.id].update(found.reasons)
            self.reasons[order.id]["RIDER_SEARCH_RADIUS"] = DecisionReason(
                code="RIDER_SEARCH_RADIUS",
                message="Rider grid search radius in meters.",
                value=found.search_radius_meters,
            )
        if not found.options:
            self.reject(task.orders, "NO_FEASIBLE_RIDER")

    def provisional_tasks(self) -> tuple[list[BatchTask], dict[UUID, CandidateStore]]:
        load: dict[UUID, int] = defaultdict(int)
        stock: dict[UUID, dict[str, int]] = defaultdict(lambda: defaultdict(int))
        by_store: dict[UUID, list[Order]] = defaultdict(list)
        selections: dict[UUID, CandidateStore] = {}
        for order in self.snapshot.orders:
            candidates = self.find_stores(order, load, stock)
            if not candidates:
                continue
            selected = candidates[0]
            store_id = selected.store.id
            selections[order.id] = selected
            by_store[store_id].append(order)
            if order.status == OrderStatus.PLACED:
                load[store_id] += 1
                for item in order.items:
                    stock[store_id][item.sku_id] += item.quantity
        tasks = [
            task
            for store_id, orders in by_store.items()
            for task in self.batch(self.snapshot.stores[store_id], orders)
        ]
        return tasks, selections

    def batch(self, store: Store, orders: list[Order]) -> list[BatchTask]:
        return batch_orders(
            store,
            orders,
            self.grid,
            self.routing,
            self.config,
            self.now,
            lambda task: bool(self.find_riders(task, limit=1).options),
            optimized=self.mode == DispatchMode.OPTIMIZED,
        )


def prepare_assignment(
    cycle: DispatchCycle,
    option: RiderOption,
    selections: dict[UUID, CandidateStore],
    rider_search: CandidateRiders,
    now: datetime,
) -> tuple[RoutePlan, list[EtaPrediction], list[DecisionReason]] | None:
    result = plan_route(
        option.task.store,
        option.rider,
        option.estimate,
        option.pickup_leg,
        cycle.routing,
        cycle.config,
        now,
    )
    if result is None:
        cycle.reject(option.task.orders, "NO_FEASIBLE_RIDER")
        return None
    route, etas = result
    chosen = [selections[order.id] for order in option.task.orders]
    reasons = (
        chosen[0].score.decision_reasons
        + option.assignment.decision_reasons
        + list(rider_search.reasons.values())
        + [
            DecisionReason(
                code="STORE_SEARCH_RADIUS",
                message="Store grid search radius in meters.",
                value=max(item.search_radius_meters for item in chosen),
            ),
            DecisionReason(
                code="RIDER_SEARCH_RADIUS",
                message="Rider grid search radius in meters.",
                value=rider_search.search_radius_meters,
            ),
            DecisionReason(code="ROUTING_MODE", message=route.routing_mode.value),
        ]
    )
    if len(option.task.orders) > 1:
        reasons.append(
            DecisionReason(
                code="BATCH_SAVINGS",
                message="Estimated shared fulfillment savings in seconds.",
                value=option.task.estimated_savings_seconds,
            )
        )
    if route.solver_status == SolverStatus.FALLBACK:
        reasons.append(
            DecisionReason(
                code="ROUTE_FALLBACK",
                message="Retained the validated savings-based stop sequence.",
            )
        )
    return route, etas, reasons


def assign(
    session: Session,
    record: PlanRecord,
    cycle: DispatchCycle,
    option: RiderOption,
    selections: dict[UUID, CandidateStore],
    rider_search: CandidateRiders,
) -> tuple[bool, bool]:
    prepared = prepare_assignment(cycle, option, selections, rider_search, utc_now())
    if prepared is None:
        return False, False
    route, etas, reasons = prepared
    violation = persist_assignment(
        session, record, cycle.snapshot, option, route, etas, reasons, cycle.config
    )
    if violation:
        cycle.reject(option.task.orders, violation)
        return False, False
    return True, route.solver_status == SolverStatus.FALLBACK


def run_cycle(
    cycle: DispatchCycle,
    started: float,
    commit_assignment: Callable[
        [RiderOption, dict[UUID, CandidateStore], CandidateRiders], tuple[bool, bool]
    ],
    clock: Callable[[], datetime],
) -> DispatchDiagnostics:
    tasks, selections = cycle.provisional_tasks()
    candidates = {task.id: cycle.find_riders(task) for task in tasks}
    for task in tasks:
        cycle.record_rider_search(task, candidates[task.id])
    matched = match_riders(
        tasks,
        (option for result in candidates.values() for option in result.options),
        cycle.config,
        cycle.mode,
    )
    fallback_reasons = {matched.fallback_reason} if matched.fallback_reason else set()
    assigned = set()
    for option in matched.assignments:
        success, route_fallback = commit_assignment(
            option,
            selections,
            candidates[option.task.id],
        )
        if success:
            assigned.update(order.id for order in option.task.orders)
        if route_fallback:
            fallback_reasons.add("route_solver_fallback")

    # Reconsider skipped orders individually with the remaining real stock and rider slots.
    for order in cycle.snapshot.orders:
        if order.id in assigned:
            continue
        cycle.now = clock()
        for selected in cycle.find_stores(order, {}, {}):
            task = cycle.batch(selected.store, [order])[0]
            found = cycle.find_riders(task)
            cycle.record_rider_search(task, found)
            if cycle.mode == DispatchMode.BASELINE:
                options = sorted(
                    found.options, key=lambda pair: (pair.rider.on_shift_since, pair.rider.id)
                )
            else:
                options = sorted(found.options, key=lambda pair: (pair.cost, pair.rider.id))
            for option in options:
                success, _ = commit_assignment(
                    option,
                    {order.id: selected},
                    found,
                )
                if success:
                    assigned.add(order.id)
                    if cycle.mode == DispatchMode.OPTIMIZED:
                        fallback_reasons.add("feasible_single_order_retry")
                    break
            if order.id in assigned:
                break
        if order.id not in assigned:
            if not any(key.startswith("NO_FEASIBLE") for key in cycle.reasons[order.id]):
                cycle.reject((order,), "NO_FEASIBLE_RIDER")
            cycle.snapshot.unassigned.append(
                UnassignedOrder(
                    order_id=order.id,
                    decision_reasons=list(cycle.reasons[order.id].values()),
                )
            )
    status = matched.solver_status
    if fallback_reasons:
        status = SolverStatus.FALLBACK
    elif cycle.snapshot.orders and not assigned:
        status = SolverStatus.INFEASIBLE
    return DispatchDiagnostics(
        mode=cycle.mode,
        optimization_config_version=cycle.config.version,
        solver_status=status,
        solver_duration_seconds=matched.solver_duration_seconds,
        fallback_used=bool(fallback_reasons),
        fallback_reason=",".join(sorted(fallback_reasons)) or None,
        decision_latency_seconds=perf_counter() - started,
        geo_grid_status=HealthStatus.DEGRADED if cycle.grid.degraded else HealthStatus.OK,
    )


def optimize_dispatch(
    session: Session,
    payload: DispatchOptimizeRequest,
    settings: Settings,
) -> DispatchPlan:
    """Run one planning cycle. The caller owns the encompassing database transaction."""
    started = perf_counter()
    if payload.simulation_run_id and not session.get(SimulationRun, payload.simulation_run_id):
        raise SimulationRunNotFound("Simulation run does not exist")
    snapshot = load_snapshot(session, payload)
    original_store_loads = {store.id: store.current_load for store in snapshot.stores.values()}
    now = utc_now()
    rain = active_rain_multiplier(
        session, payload.simulation_run_id, now, settings.routing_rain_multiplier
    )
    record = PlanRecord(
        created_at=now,
        planning_window_seconds=payload.planning_window_seconds
        or settings.reoptimization_interval_seconds,
        simulation_run_id=payload.simulation_run_id,
        is_simulated=payload.simulation_run_id is not None
        or any(order.is_simulated for order in snapshot.orders),
        assignments=[],
    )
    session.add(record)
    session.flush()
    with ExitStack() as resources:
        client = resources.enter_context(httpx.Client())
        adapter = None
        if settings.geo_grid_redis_enabled:
            redis = resources.enter_context(
                Redis.from_url(
                    settings.redis_url.get_secret_value(),
                    decode_responses=True,
                    socket_timeout=settings.routing_timeout_seconds,
                    socket_connect_timeout=settings.routing_timeout_seconds,
                    retry=Retry(NoBackoff(), 0),
                )
            )
            adapter = RedisGeoGridAdapter(redis)
        grid = GeoGridIndex(settings.geo_grid_cell_size_meters, adapter)
        grid.update_many(
            [
                *(
                    ("order", order.id, Coordinate.model_validate(order.customer_location))
                    for order in snapshot.orders
                ),
                *(
                    ("store", store.id, Coordinate.model_validate(store.location))
                    for store in snapshot.stores.values()
                ),
                *(
                    ("rider", rider.id, Coordinate.model_validate(rider.current_location))
                    for rider in snapshot.riders.values()
                ),
            ]
        )
        cycle = DispatchCycle(
            snapshot,
            grid,
            routing_provider(settings, client, rain),
            OptimizationConfig(settings),
            payload.mode,
            now,
        )
        diagnostics = run_cycle(
            cycle,
            started,
            lambda option, selections, riders: assign(
                session, record, cycle, option, selections, riders
            ),
            utc_now,
        )
    record.diagnostics = diagnostics.model_dump(mode="json")
    record.unassigned_orders = [order.model_dump(mode="json") for order in snapshot.unassigned]
    session.flush()
    plan = plan_response(record)
    queue_dispatch_events(
        session,
        plan,
        {
            store.id: store.current_load
            for store in snapshot.stores.values()
            if store.current_load != original_store_loads[store.id]
        },
    )
    return plan
