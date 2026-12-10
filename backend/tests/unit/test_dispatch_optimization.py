from dataclasses import replace
from datetime import UTC, datetime, timedelta
from uuid import UUID

import pytest

from app.core.config import Settings
from app.domain.enums import (
    OrderStatus,
    RiderStatus,
    RoutingMode,
    SolverStatus,
    StopType,
    StoreStatus,
)
from app.integrations.routing import RouteLeg
from app.models import Order, OrderItem, Rider, Store
from app.optimization.batching import BatchTask, batch_orders
from app.optimization.config import OptimizationConfig
from app.optimization.geo_grid import GeoGridIndex
from app.optimization.geo_utils import distance_meters, unproject
from app.optimization.rider_matching import RiderOption, match_riders, rider_option
from app.optimization.route_planner import estimate_trip, plan_route
from app.optimization.store_scoring import score_store
from app.schemas.common import Coordinate

NOW = datetime(2026, 12, 10, 8, tzinfo=UTC)


class TestRoutingProvider:
    __test__ = False

    def route(self, start: Coordinate, end: Coordinate) -> RouteLeg:
        distance = distance_meters(start, end)
        return RouteLeg(distance, distance, RoutingMode.LOCAL_GRAPH)


def make_store(store_id: int = 1, *, load: int = 0) -> Store:
    return Store(
        id=UUID(int=store_id),
        is_simulated=True,
        current_load=load,
        load_capacity=3,
        status=StoreStatus.OPEN,
        **unproject(0, 0).model_dump(),
    )


def make_order(order_id: int, meters: int, sla: int = 1200) -> Order:
    return Order(
        id=UUID(int=order_id),
        status=OrderStatus.PLACED,
        is_simulated=True,
        placed_at=NOW,
        sla_deadline_at=NOW + timedelta(seconds=sla),
        items=[OrderItem(sku_id="milk", quantity=2)],
        **unproject(meters, 0).model_dump(),
    )


def make_rider(rider_id: int, *, capacity: int = 3, break_in: int = 900) -> Rider:
    return Rider(
        id=UUID(int=rider_id),
        status=RiderStatus.AVAILABLE,
        is_simulated=True,
        current_order_count=0,
        max_order_capacity=capacity,
        workload_seconds_today=0,
        on_shift_since=NOW - timedelta(hours=1),
        break_due_at=NOW + timedelta(seconds=break_in),
        **unproject(0, 0).model_dump(),
    )


def test_store_rejects_stock_out_and_full_load_before_routing(monkeypatch) -> None:
    routing = TestRoutingProvider()
    order, store = make_order(2, 200), make_store()
    config = OptimizationConfig(Settings.model_construct())
    good = score_store(store, order, {"milk": 2}, 0, routing, NOW, config, picking_seconds=60)
    loaded = score_store(store, order, {"milk": 2}, 2, routing, NOW, config, picking_seconds=60)
    assert good.is_eligible and loaded.is_eligible
    assert 0 <= good.score < loaded.score <= 1

    def forbidden(*_args):
        pytest.fail("An ineligible store should not call routing")

    monkeypatch.setattr(routing, "route", forbidden)
    rejected = score_store(store, order, {"milk": 1}, 3, routing, NOW, config, picking_seconds=60)
    assert not rejected.is_eligible
    assert rejected.stock_coverage_percent == 50
    assert {reason.code for reason in rejected.rejection_reasons} == {
        "INSUFFICIENT_STOCK",
        "STORE_LOAD_LIMIT",
    }


@pytest.mark.parametrize(
    ("deadline", "capacity", "break_in", "duration_limit", "count"),
    [
        (1200, 2, 900, 900, 1),
        (302, 2, 900, 900, 2),
        (1200, 1, 900, 900, 2),
        (1200, 3, 302, 900, 2),
        (1200, 3, 900, 302, 2),
    ],
)
def test_clarke_wright_merges_only_safe_compatible_orders(
    deadline,
    capacity,
    break_in,
    duration_limit,
    count,
) -> None:
    config = OptimizationConfig(Settings.model_construct(max_batch_duration_seconds=duration_limit))
    routing, grid = TestRoutingProvider(), GeoGridIndex()
    store, rider = make_store(), make_rider(4, capacity=capacity, break_in=break_in)
    orders = [make_order(2, 200, deadline), make_order(3, 220, deadline)]
    grid.update_many(
        ("order", order.id, Coordinate.model_validate(order.customer_location)) for order in orders
    )
    tasks = batch_orders(
        store,
        orders,
        grid,
        routing,
        config,
        NOW,
        lambda task: isinstance(rider_option(task, rider, routing, config, NOW), RiderOption),
        optimized=True,
    )
    assert len(tasks) == count
    if count == 1:
        assert set(tasks[0].orders) == set(orders)
        assert tasks[0].estimated_savings_seconds > 0
        option = rider_option(tasks[0], rider, routing, config, NOW)
        assert isinstance(option, RiderOption)
        result = plan_route(store, rider, option.estimate, option.pickup_leg, routing, config, NOW)
        assert result is not None
        route, etas = result
        assert route.solver_status == SolverStatus.FEASIBLE
        assert [stop.stop_type for stop in route.stops] == [
            StopType.PICKUP,
            StopType.PICKUP,
            StopType.DELIVERY,
            StopType.DELIVERY,
        ]
        assert all(eta.is_simulated and eta.predicted_eta_at > NOW for eta in etas)
    else:
        assert all(len(task.orders) == 1 for task in tasks)
        assert all(
            isinstance(rider_option(task, rider, routing, config, NOW), RiderOption)
            for task in tasks
        )


def test_hungarian_minimizes_total_cost_with_stable_id_ties() -> None:
    routing, store = TestRoutingProvider(), make_store()
    config = OptimizationConfig(Settings.model_construct())
    tasks = [
        BatchTask(store, estimate_trip(store, (make_order(id, 200),), None, routing, config))
        for id in (2, 3)
    ]
    riders = [make_rider(4), make_rider(5)]
    options = []
    for task, costs in zip(tasks, ((0.1, 0.3), (0.15, 0.8)), strict=True):
        for rider, cost in zip(riders, costs, strict=True):
            option = rider_option(task, rider, routing, config, NOW)
            assert isinstance(option, RiderOption)
            options.append(replace(option, cost=cost))
    matched = match_riders(tasks, options, config)
    assert matched.solver_status == SolverStatus.OPTIMAL and not matched.fallback_used
    assert [pair.rider.id for pair in matched.assignments] == [riders[1].id, riders[0].id]
    tied = match_riders(tasks[::-1], [replace(pair, cost=0.1) for pair in options[::-1]], config)
    assert [pair.rider.id for pair in tied.assignments] == [rider.id for rider in riders]
    sparse = match_riders(
        tasks, [option for option in options if option.rider == riders[0]], config
    )
    assert sparse.solver_status == SolverStatus.FALLBACK
    assert sparse.fallback_reason == "insufficient_feasible_rider_slots"
    assert len(sparse.assignments) == 1
    timeout = match_riders(
        tasks, options, OptimizationConfig(Settings.model_construct(solver_timeout_seconds=1e-12))
    )
    assert timeout.fallback_reason == "hungarian_timeout"
    assert timeout.solver_duration_seconds > 0


@pytest.mark.parametrize(
    ("status", "workload", "shift", "reason"),
    [
        (RiderStatus.ON_BREAK, 0, 100, "RIDER_UNAVAILABLE"),
        (RiderStatus.OFFLINE, 0, 100, "RIDER_UNAVAILABLE"),
        (RiderStatus.AVAILABLE, 28700, 100, "RIDER_SAFETY_LIMIT"),
        (RiderStatus.AVAILABLE, 0, 28700, "RIDER_SAFETY_LIMIT"),
    ],
)
def test_rider_hard_filters(status, workload, shift, reason) -> None:
    routing, store = TestRoutingProvider(), make_store()
    config = OptimizationConfig(Settings.model_construct())
    order, rider = make_order(2, 200), make_rider(4)
    rider.status = status
    rider.workload_seconds_today = workload
    rider.on_shift_since = NOW - timedelta(seconds=shift)
    task = BatchTask(store, estimate_trip(store, (order,), None, routing, config))
    assert rider_option(task, rider, routing, config, NOW) == reason
