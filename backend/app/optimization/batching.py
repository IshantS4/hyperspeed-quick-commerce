from collections.abc import Callable, Iterable
from dataclasses import dataclass
from datetime import datetime
from itertools import product
from uuid import UUID

from app.integrations.routing import RoutingProvider
from app.models import Order, Store
from app.schemas.common import Coordinate

from .config import OptimizationConfig
from .geo_grid import GeoGridIndex
from .geo_utils import distance_meters
from .route_planner import TripEstimate, estimate_trip, trip_violation


@dataclass(frozen=True)
class BatchTask:
    store: Store
    estimate: TripEstimate
    estimated_savings_seconds: float = 0.0

    @property
    def orders(self) -> tuple[Order, ...]:
        return self.estimate.orders

    @property
    def id(self) -> UUID:
        return min(order.id for order in self.orders)


def batch_orders(
    store: Store,
    orders: Iterable[Order],
    grid: GeoGridIndex,
    routing: RoutingProvider,
    config: OptimizationConfig,
    now: datetime,
    can_serve: Callable[[BatchTask], bool],
    *,
    optimized: bool,
) -> list[BatchTask]:
    """Apply directed Clarke–Wright savings to compatible route endpoints."""
    settings = config.settings
    singles = {
        order.id: BatchTask(store, estimate_trip(store, (order,), None, routing, config))
        for order in orders
    }
    if not optimized or len(singles) < 2 or settings.max_batch_order_count < 2:
        return list(singles.values())

    depot = Coordinate.model_validate(store.location)
    locations = {
        order_id: Coordinate.model_validate(task.orders[0].customer_location)
        for order_id, task in singles.items()
    }
    standalone = {key: task.estimate.duration_seconds for key, task in singles.items()}
    from_store = {
        key: routing.route(depot, point).duration_seconds for key, point in locations.items()
    }
    to_store = {
        key: routing.route(point, depot).duration_seconds for key, point in locations.items()
    }
    rings = (settings.max_batch_dropoff_separation_meters + grid.cell_size_meters - 1) // (
        grid.cell_size_meters
    )
    savings = []
    for first, location in locations.items():
        nearby = grid.search(
            "order",
            location,
            max_rings=rings,
            limit=settings.geo_grid_candidate_limit,
            eligible=lambda second, first=first, location=location: (
                second != first
                and second in singles
                and distance_meters(location, locations[second])
                <= settings.max_batch_dropoff_separation_meters
            ),
        )
        for second in nearby.entity_ids:
            leg = routing.route(location, locations[second])
            saving = to_store[first] + from_store[second] - leg.duration_seconds
            if saving > 0:
                savings.append((-saving, first, second))

    tasks = singles.copy()
    for _, first, second in sorted(savings):
        left, right = tasks[first], tasks[second]
        if left is right or len(left.orders) + len(right.orders) > settings.max_batch_order_count:
            continue
        for start, end in product(
            (left.orders, left.orders[::-1]), (right.orders, right.orders[::-1])
        ):
            if start[-1].id != first or end[0].id != second:
                continue
            combined = start + end
            if any(
                distance_meters(locations[a.id], locations[b.id])
                > settings.max_batch_dropoff_separation_meters
                for a in start
                for b in end
            ):
                continue
            estimate = estimate_trip(store, combined, None, routing, config)
            time_saved = sum(standalone[order.id] for order in combined) - estimate.duration_seconds
            task = BatchTask(store, estimate, time_saved)
            if time_saved > 0 and not trip_violation(estimate, now, config) and can_serve(task):
                for order in combined:
                    tasks[order.id] = task
                break
    return sorted({task.id: task for task in tasks.values()}.values(), key=lambda task: task.id)
