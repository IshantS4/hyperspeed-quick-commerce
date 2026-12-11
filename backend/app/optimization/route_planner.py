from dataclasses import dataclass
from datetime import datetime, timedelta
from math import ceil, floor
from uuid import uuid4

from ortools.constraint_solver import pywrapcp, routing_enums_pb2

from app.domain.eligibility import rider_is_eligible
from app.domain.enums import OrderStatus, RoutingMode, SolverStatus, StopType
from app.integrations.routing import RouteLeg, RoutingProvider
from app.models import Order, Rider, Store
from app.schemas.common import Coordinate
from app.schemas.dispatch import RoutePlan, RouteStop
from app.schemas.orders import EtaPrediction

from .config import OptimizationConfig

ROUTING_MODE_ORDER = (
    RoutingMode.OSRM,
    RoutingMode.LOCAL_GRAPH,
    RoutingMode.SIMULATED_ESTIMATE,
)


@dataclass(frozen=True)
class TripEstimate:
    orders: tuple[Order, ...]
    pickup_seconds: float
    delivery_seconds: tuple[float, ...]
    distance_meters: float
    routing_mode: RoutingMode
    route_geometry: tuple[Coordinate, ...] | None = None

    @property
    def duration_seconds(self) -> float:
        return self.delivery_seconds[-1]


def picking_time(orders: tuple[Order, ...], config: OptimizationConfig) -> int:
    return (
        config.settings.dispatch_picking_seconds
        if any(order.status != OrderStatus.READY_FOR_DISPATCH for order in orders)
        else 0
    )


def estimate_trip(
    store: Store,
    orders: tuple[Order, ...],
    pickup_leg: RouteLeg | None,
    routing: RoutingProvider,
    config: OptimizationConfig,
) -> TripEstimate:
    location = Coordinate.model_validate(store.location)
    pickup_seconds = max(
        pickup_leg.duration_seconds if pickup_leg else 0, picking_time(orders, config)
    )
    elapsed = pickup_seconds
    distance = pickup_leg.distance_meters if pickup_leg else 0.0
    modes = [pickup_leg.routing_mode] if pickup_leg and pickup_leg.distance_meters else []
    route_geometry: list[Coordinate] = []
    if pickup_leg and pickup_leg.geometry:
        route_geometry.extend(pickup_leg.geometry)
    elif pickup_leg:
        route_geometry.extend((location,))
    deliveries = []
    for order in orders:
        destination = Coordinate.model_validate(order.customer_location)
        leg = routing.route(location, destination)
        modes.append(leg.routing_mode)
        if leg.geometry:
            route_geometry.extend(leg.geometry)
        else:
            route_geometry.extend((location, destination))
        distance += leg.distance_meters
        elapsed += leg.duration_seconds + config.settings.dispatch_dropoff_service_seconds
        deliveries.append(elapsed)
        location = destination
    return TripEstimate(
        orders,
        pickup_seconds,
        tuple(deliveries),
        distance,
        max(modes, key=ROUTING_MODE_ORDER.index),
        tuple(route_geometry) if route_geometry else None,
    )


def trip_violation(
    estimate: TripEstimate, now: datetime, config: OptimizationConfig, rider: Rider | None = None
) -> str | None:
    settings = config.settings
    if any(
        order.sla_deadline_at < now + timedelta(seconds=elapsed)
        for order, elapsed in zip(estimate.orders, estimate.delivery_seconds, strict=True)
    ):
        return "ORDER_SLA_LIMIT"
    if len(estimate.orders) > 1:
        if now + timedelta(seconds=estimate.duration_seconds) > min(
            order.sla_deadline_at for order in estimate.orders
        ):
            return "BATCH_SLA_LIMIT"
        if (
            estimate.duration_seconds > settings.max_batch_duration_seconds
            or estimate.distance_meters > settings.max_batch_distance_meters
        ):
            return "BATCH_ROUTE_LIMIT"
    if rider is not None and not rider_is_eligible(
        rider,
        now,
        settings,
        order_count=len(estimate.orders),
        expected_work_seconds=ceil(estimate.duration_seconds),
    ):
        return "RIDER_SAFETY_LIMIT"
    return None


def tsp_order(
    store: Store,
    estimate: TripEstimate,
    pickup_leg: RouteLeg,
    routing: RoutingProvider,
    config: OptimizationConfig,
    now: datetime,
) -> tuple[Order, ...] | None:
    """Solve an open route starting at a shared pickup depot and ending at a dummy node."""
    settings = config.settings
    orders = tuple(sorted(estimate.orders, key=lambda order: order.id))
    locations = [Coordinate.model_validate(store.location)] + [
        Coordinate.model_validate(order.customer_location) for order in orders
    ]
    terminal = len(locations)
    legs = [[routing.route(start, end) for end in locations] for start in locations]
    manager = pywrapcp.RoutingIndexManager(terminal + 1, 1, [0], [terminal])
    model = pywrapcp.RoutingModel(manager)

    def metrics(start: int, end: int) -> tuple[int, int]:
        source, target = manager.IndexToNode(start), manager.IndexToNode(end)
        if target == terminal:
            return 0, 0
        leg = legs[source][target]
        return (
            ceil(leg.duration_seconds + settings.dispatch_dropoff_service_seconds),
            ceil(leg.distance_meters),
        )

    time_index = model.RegisterTransitCallback(lambda start, end: metrics(start, end)[0])
    distance_index = model.RegisterTransitCallback(lambda start, end: metrics(start, end)[1])
    cost_index = model.RegisterTransitCallback(
        lambda start, end: round(
            1000
            * (
                config.rider_duration_weight * metrics(start, end)[0] / settings.order_sla_seconds
                + config.rider_distance_weight
                * metrics(start, end)[1]
                / settings.max_batch_distance_meters
            )
        )
    )
    model.SetArcCostEvaluatorOfAllVehicles(cost_index)
    deadline = min(order.sla_deadline_at for order in orders)
    time_limit = min(settings.max_batch_duration_seconds, floor((deadline - now).total_seconds()))
    if ceil(estimate.pickup_seconds) > time_limit:
        return None
    model.AddDimension(time_index, 0, time_limit, False, "Time")
    model.AddDimension(distance_index, 0, settings.max_batch_distance_meters, False, "Distance")
    model.GetDimensionOrDie("Time").CumulVar(model.Start(0)).SetValue(ceil(estimate.pickup_seconds))
    model.GetDimensionOrDie("Distance").CumulVar(model.Start(0)).SetValue(
        ceil(pickup_leg.distance_meters)
    )
    parameters = pywrapcp.DefaultRoutingSearchParameters()
    parameters.first_solution_strategy = routing_enums_pb2.FirstSolutionStrategy.PATH_CHEAPEST_ARC
    parameters.local_search_metaheuristic = (
        routing_enums_pb2.LocalSearchMetaheuristic.GREEDY_DESCENT
    )
    if config.deterministic:
        parameters.solution_limit = 100
    else:
        parameters.time_limit.FromMilliseconds(max(1, int(settings.solver_timeout_seconds * 1000)))
    solution = model.SolveWithParameters(parameters)
    if solution is None:
        return None
    result = []
    index = solution.Value(model.NextVar(model.Start(0)))
    while not model.IsEnd(index):
        result.append(orders[manager.IndexToNode(index) - 1])
        index = solution.Value(model.NextVar(index))
    return tuple(result)


def plan_route(
    store: Store,
    rider: Rider,
    estimate: TripEstimate,
    pickup_leg: RouteLeg,
    routing: RoutingProvider,
    config: OptimizationConfig,
    now: datetime,
) -> tuple[RoutePlan, list[EtaPrediction]] | None:
    if trip_violation(estimate, now, config, rider):
        return None
    status = SolverStatus.FEASIBLE
    if len(estimate.orders) > 1:
        ordered = tsp_order(store, estimate, pickup_leg, routing, config, now)
        optimized = estimate_trip(store, ordered, pickup_leg, routing, config) if ordered else None
        if optimized and not trip_violation(optimized, now, config, rider):
            estimate = optimized
        else:
            status = SolverStatus.FALLBACK
    pickup_at = now + timedelta(seconds=estimate.pickup_seconds)
    pickups = [
        RouteStop(
            sequence=index,
            stop_type=StopType.PICKUP,
            order_id=order.id,
            location=Coordinate.model_validate(store.location),
            estimated_arrival_at=pickup_at,
        )
        for index, order in enumerate(estimate.orders, 1)
    ]
    deliveries, predictions = [], []
    for index, (order, elapsed) in enumerate(
        zip(estimate.orders, estimate.delivery_seconds, strict=True), len(pickups) + 1
    ):
        eta_at = now + timedelta(seconds=elapsed)
        deliveries.append(
            RouteStop(
                sequence=index,
                stop_type=StopType.DELIVERY,
                order_id=order.id,
                location=Coordinate.model_validate(order.customer_location),
                estimated_arrival_at=eta_at,
            )
        )
        predictions.append(
            EtaPrediction(
                order_id=order.id,
                predicted_eta_at=eta_at,
                eta_seconds=elapsed,
                confidence=None,
                model_version=config.version,
                calculated_at=now,
                is_simulated=order.is_simulated or estimate.routing_mode != RoutingMode.OSRM,
            )
        )
    return RoutePlan(
        id=uuid4(),
        store_id=store.id,
        rider_id=rider.id,
        order_ids=[order.id for order in estimate.orders],
        routing_mode=estimate.routing_mode,
        stops=pickups + deliveries,
        total_distance_meters=estimate.distance_meters,
        total_duration_seconds=estimate.duration_seconds,
        solver_status=status,
        created_at=now,
        route_geometry=list(estimate.route_geometry) if estimate.route_geometry else None,
    ), predictions
