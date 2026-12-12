from collections.abc import Callable
from dataclasses import dataclass
from datetime import datetime
from time import perf_counter
from uuid import UUID

from app.domain.enums import DispatchMode, SolverStatus
from app.integrations.routing import RouteLeg, RoutingProvider
from app.models import Rider
from app.optimization.geo_grid import GeoGridIndex
from app.optimization.rider_matching import RiderOption, rider_option
from app.optimization.route_planner import picking_time
from app.optimization.store_scoring import score_store, stock_coverage_ratio, store_rejections
from app.schemas.common import Coordinate, DecisionReason
from app.schemas.simulation import SimulationDispatch
from app.services.dispatch_persistence import stock_for
from app.services.dispatch_service import (
    CandidateRiders,
    CandidateStore,
    DispatchCycle,
    prepare_assignment,
    run_cycle,
)
from app.services.dispatch_snapshot import PRIORITY_ORDER

from .overflow import OverflowDispatch


class SimulationRouting:
    def __init__(
        self, provider: RoutingProvider, multiplier: Callable[[Coordinate, Coordinate], float]
    ):
        self.provider = provider
        self.multiplier = multiplier
        self.cache: dict[tuple[float, float, float, float], RouteLeg] = {}
        self.route_calls = 0
        self.provider_seconds = 0.0

    def dry_route(self, start: Coordinate, end: Coordinate) -> RouteLeg:
        self.route_calls += 1
        key = start.latitude, start.longitude, end.latitude, end.longitude
        if key not in self.cache:
            started = perf_counter()
            self.cache[key] = self.provider.route(start, end)
            self.provider_seconds += perf_counter() - started
        return self.cache[key]

    def route(self, start: Coordinate, end: Coordinate) -> RouteLeg:
        leg = self.dry_route(start, end)
        return RouteLeg(
            leg.distance_meters,
            leg.duration_seconds * self.multiplier(start, end),
            leg.routing_mode,
            leg.geometry,
        )


@dataclass(frozen=True)
class PlanningMeasurement:
    order_count: int
    store_count: int
    rider_count: int
    decision_latency_seconds: float
    solver_duration_seconds: float
    routing_provider_seconds: float
    route_calls: int
    route_cache_misses: int
    solver_status: SolverStatus
    fallback_reason: str | None
    assigned_order_count: int
    started_at: datetime
    ended_at: datetime


def plan(
    cycle: DispatchCycle,
    availability: dict[UUID, float],
    accept: Callable[[RiderOption, SimulationDispatch], bool],
    started: float,
    overflow: OverflowDispatch | None = None,
) -> tuple[float, SolverStatus, str | None, int]:
    assigned = 0

    def commit(
        option: RiderOption, stores: dict[UUID, CandidateStore], riders: CandidateRiders
    ) -> tuple[bool, bool]:
        nonlocal assigned
        prepared = prepare_assignment(cycle, option, stores, riders, cycle.now)
        if prepared is None:
            return False, False
        route, etas, reasons = prepared
        if cycle.required_store_by_order:
            reasons.append(
                DecisionReason(
                    code="SERVICE_AREA_STORE",
                    message="The order is assigned to the dark store that serves its area.",
                )
            )
        if cycle.mode == DispatchMode.BASELINE:
            if not cycle.required_store_by_order:
                reasons.append(
                    DecisionReason(
                        code="NEAREST_ELIGIBLE_STORE",
                        message="Shortest routed distance.",
                    )
                )
            reasons.append(
                DecisionReason(code="FIRST_AVAILABLE_RIDER", message="Earliest availability first.")
            )
        if not accept(
            option, SimulationDispatch(route=route, eta_predictions=etas, decision_reasons=reasons)
        ):
            return False, False
        assigned += len(route.order_ids)
        return True, route.solver_status == SolverStatus.FALLBACK

    if overflow is not None:
        overflow.dispatch(cycle, commit)
        return 0.0, SolverStatus.FEASIBLE if assigned else SolverStatus.INFEASIBLE, None, assigned
    if cycle.mode == DispatchMode.BASELINE:
        baseline(cycle, availability, commit)
        return 0.0, SolverStatus.FEASIBLE if assigned else SolverStatus.INFEASIBLE, None, assigned
    cycle.snapshot.orders.sort(
        key=lambda order: (
            PRIORITY_ORDER.index(order.priority),
            order.sla_deadline_at,
            order.placed_at,
            order.id,
        )
    )
    populate_grid(cycle)
    diagnostics = run_cycle(cycle, started, commit, lambda: cycle.now)
    return (
        diagnostics.solver_duration_seconds,
        diagnostics.solver_status,
        diagnostics.fallback_reason,
        assigned,
    )


def populate_grid(cycle: DispatchCycle) -> None:
    grid: GeoGridIndex = cycle.grid
    grid.update_many(
        [
            *(
                ("order", order.id, Coordinate.model_validate(order.customer_location))
                for order in cycle.snapshot.orders
            ),
            *(
                ("store", store.id, Coordinate.model_validate(store.location))
                for store in cycle.snapshot.stores.values()
            ),
            *(
                ("rider", rider.id, Coordinate.model_validate(rider.current_location))
                for rider in cycle.snapshot.riders.values()
            ),
        ]
    )


def baseline(
    cycle: DispatchCycle,
    availability: dict[UUID, float],
    commit: Callable[[RiderOption, dict[UUID, CandidateStore], CandidateRiders], tuple[bool, bool]],
) -> None:
    riders: list[Rider] = sorted(
        cycle.snapshot.riders.values(), key=lambda rider: (availability[rider.id], rider.id)
    )
    for order in sorted(cycle.snapshot.orders, key=lambda order: (order.placed_at, order.id)):
        if not riders:
            break
        candidates = []
        for store in cycle.snapshot.stores.values():
            if not cycle.store_can_serve(store.id, order):
                continue
            stock = stock_for(cycle.snapshot, store, held=False)
            if store_rejections(store, stock_coverage_ratio(order, stock), store.current_load):
                continue
            score = score_store(
                store,
                order,
                stock,
                store.current_load,
                cycle.routing,
                cycle.now,
                cycle.config,
                picking_seconds=picking_time((order,), cycle.config),
            )
            candidates.append(CandidateStore(store, score, 0))
        if not candidates:
            continue
        selected = min(
            candidates, key=lambda item: (item.score.estimated_distance_meters, item.store.id)
        )
        task = cycle.batch(selected.store, [order])[0]
        for rider in riders:
            candidate = rider_option(task, rider, cycle.routing, cycle.config, cycle.now)
            if (
                isinstance(candidate, RiderOption)
                and commit(candidate, {order.id: selected}, CandidateRiders([candidate], {}, 0))[0]
            ):
                riders.remove(rider)
                break
