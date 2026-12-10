from collections import defaultdict
from collections.abc import Iterable
from concurrent.futures import ThreadPoolExecutor, TimeoutError
from dataclasses import dataclass
from datetime import datetime
from math import atan2, degrees
from threading import BoundedSemaphore
from time import perf_counter
from uuid import UUID

import numpy as np
from scipy.optimize import linear_sum_assignment

from app.domain.eligibility import rider_is_eligible
from app.domain.enums import DispatchMode, RiderStatus, SolverStatus
from app.integrations.routing import RouteLeg, RoutingProvider
from app.models import Rider
from app.schemas.common import Coordinate, DecisionReason
from app.schemas.dispatch import RiderAssignment

from .batching import BatchTask
from .config import OptimizationConfig
from .geo_utils import project
from .route_planner import TripEstimate, estimate_trip, trip_violation

SOLVER_WORKERS = 2
_executor = ThreadPoolExecutor(max_workers=SOLVER_WORKERS, thread_name_prefix="rider-matching")
_solver_slots = BoundedSemaphore(SOLVER_WORKERS)


@dataclass(frozen=True)
class RiderOption:
    rider: Rider
    task: BatchTask
    pickup_leg: RouteLeg
    estimate: TripEstimate
    cost: float
    assignment: RiderAssignment


@dataclass(frozen=True)
class MatchingResult:
    assignments: tuple[RiderOption, ...]
    solver_status: SolverStatus
    solver_duration_seconds: float
    fallback_reason: str | None = None

    @property
    def fallback_used(self) -> bool:
        return self.fallback_reason is not None


def rider_option(
    task: BatchTask,
    rider: Rider,
    routing: RoutingProvider,
    config: OptimizationConfig,
    now: datetime,
) -> RiderOption | str:
    order_count = len(task.orders)
    if rider.status != RiderStatus.AVAILABLE:
        return "RIDER_UNAVAILABLE"
    if rider.max_order_capacity - rider.current_order_count < order_count:
        return "RIDER_CAPACITY_LIMIT"
    if rider.is_simulated != task.store.is_simulated or not rider_is_eligible(
        rider, now, config.settings, order_count=order_count
    ):
        return "RIDER_SAFETY_LIMIT"

    location = Coordinate.model_validate(rider.current_location)
    pickup = Coordinate.model_validate(task.store.location)
    leg = routing.route(location, pickup)
    trip = estimate_trip(task.store, task.orders, leg, routing, config)
    if reason := trip_violation(trip, now, config, rider):
        return reason

    heading_cost = 0.0
    if rider.heading_degrees is not None and location != pickup:
        x, y = project(location)
        pickup_x, pickup_y = project(pickup)
        bearing = degrees(atan2(pickup_x - x, pickup_y - y))
        heading_cost = abs((bearing - rider.heading_degrees + 180) % 360 - 180) / 180
    risk = max(
        config.normalize(elapsed, (order.sla_deadline_at - now).total_seconds())
        for order, elapsed in zip(task.orders, trip.delivery_seconds, strict=True)
    )
    projected_load = (rider.current_order_count + order_count) / rider.max_order_capacity
    cost = config.rider_cost(
        leg.duration_seconds,
        trip.duration_seconds,
        trip.distance_meters,
        heading_cost,
        projected_load,
        risk,
    )
    assignment = RiderAssignment(
        rider_id=rider.id,
        task_id=task.id,
        order_ids=[order.id for order in task.orders],
        is_eligible=True,
        estimated_pickup_time_seconds=trip.pickup_seconds,
        estimated_delivery_time_seconds=trip.duration_seconds,
        estimated_distance_meters=trip.distance_meters,
        capacity_after_assignment=rider.max_order_capacity
        - rider.current_order_count
        - order_count,
        decision_reasons=[
            DecisionReason(
                code="RIDER_COST", message="Normalized rider assignment cost.", value=cost
            ),
            DecisionReason(
                code="RIDER_PICKUP_TIME",
                message="Estimated time to collect the order.",
                value=trip.pickup_seconds,
            ),
        ],
    )
    return RiderOption(rider, task, leg, trip, cost, assignment)


def greedy_match(
    options: dict[UUID, list[RiderOption]], mode: DispatchMode
) -> tuple[RiderOption, ...]:
    used: set[UUID] = set()
    result = []
    # The earliest SLA goes first. Prefer tasks with fewer options when deadlines tie.
    tasks = sorted(
        options.values(),
        key=lambda pairs: (
            min(order.sla_deadline_at for order in pairs[0].task.orders),
            len(pairs),
            pairs[0].task.id,
        ),
    )
    for pairs in tasks:
        available = [pair for pair in pairs if pair.rider.id not in used]
        if not available:
            continue
        if mode == DispatchMode.BASELINE:
            match = min(available, key=lambda pair: (pair.rider.on_shift_since, pair.rider.id))
        else:
            match = min(available, key=lambda pair: (pair.cost, pair.rider.id))
        used.add(match.rider.id)
        result.append(match)
    return tuple(result)


def match_riders(
    tasks: Iterable[BatchTask],
    options: Iterable[RiderOption],
    config: OptimizationConfig,
    mode: DispatchMode = DispatchMode.OPTIMIZED,
) -> MatchingResult:
    start = perf_counter()
    task_ids = sorted(task.id for task in tasks)
    by_task: dict[UUID, list[RiderOption]] = defaultdict(list)
    pairs = {}
    for option in options:
        by_task[option.task.id].append(option)
        pairs[option.task.id, option.rider.id] = option
    rider_ids = sorted({rider_id for _, rider_id in pairs})

    def fallback(reason: str) -> MatchingResult:
        selected = greedy_match(by_task, mode)
        return MatchingResult(selected, SolverStatus.FALLBACK, perf_counter() - start, reason)

    if mode == DispatchMode.BASELINE:
        selected = greedy_match(by_task, mode)
        return MatchingResult(selected, SolverStatus.FEASIBLE, perf_counter() - start)
    if not pairs:
        status = SolverStatus.INFEASIBLE if task_ids else SolverStatus.FEASIBLE
        return MatchingResult((), status, perf_counter() - start)
    if len(task_ids) > len(rider_ids) or len(by_task) < len(task_ids):
        return fallback("insufficient_feasible_rider_slots")
    if len(task_ids) * len(rider_ids) > config.max_assignment_pairs:
        return fallback("assignment_matrix_limit")

    matrix = np.full((len(task_ids), len(rider_ids)), np.inf)
    rows = {task_id: i for i, task_id in enumerate(task_ids)}
    columns = {rider_id: i for i, rider_id in enumerate(rider_ids)}
    for (task_id, rider_id), option in pairs.items():
        row, col = rows[task_id], columns[rider_id]
        # Quantize the objective, then prefer aligned ranks of sorted IDs on cost ties.
        tie_break = abs(row - col) / ((len(task_ids) + 1) * (len(rider_ids) + 1))
        matrix[row, col] = round(option.cost * 1_000_000) + tie_break
    if config.deterministic:
        try:
            row_indices, col_indices = linear_sum_assignment(matrix)
        except ValueError:
            return fallback("infeasible_assignment_matrix")
        return MatchingResult(
            tuple(
                pairs[task_ids[row], rider_ids[col]]
                for row, col in zip(row_indices, col_indices, strict=True)
            ),
            SolverStatus.OPTIMAL,
            perf_counter() - start,
        )
    remaining = config.settings.solver_timeout_seconds - (perf_counter() - start)
    if remaining <= 0:
        return fallback("hungarian_timeout")
    if not _solver_slots.acquire(blocking=False):
        return fallback("hungarian_workers_busy")
    try:
        future = _executor.submit(linear_sum_assignment, matrix)
    except RuntimeError:
        _solver_slots.release()
        return fallback("hungarian_error")
    future.add_done_callback(lambda _: _solver_slots.release())
    try:
        row_indices, col_indices = future.result(
            timeout=max(0, config.settings.solver_timeout_seconds - (perf_counter() - start))
        )
    except TimeoutError:
        future.cancel()
        return fallback("hungarian_timeout")
    except ValueError:
        return fallback("infeasible_assignment_matrix")
    except RuntimeError:
        return fallback("hungarian_error")
    selected = tuple(
        pairs[task_ids[row], rider_ids[col]]
        for row, col in zip(row_indices, col_indices, strict=True)
    )
    return MatchingResult(selected, SolverStatus.OPTIMAL, perf_counter() - start)
