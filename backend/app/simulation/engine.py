from collections import Counter
from collections.abc import Callable
from dataclasses import dataclass, field
from datetime import datetime, timedelta
from heapq import heappop, heappush
from itertools import count
from math import ceil
from random import Random
from time import perf_counter
from uuid import UUID, uuid5

import httpx

from app.core.config import Settings
from app.domain.eligibility import rider_is_eligible
from app.domain.enums import (
    DispatchMode,
    DisruptionType,
    OrderPriority,
    OrderStatus,
    RiderStatus,
    RoutingMode,
    StopType,
)
from app.domain.state_machine import validate_order_transition
from app.integrations.routing import routing_provider
from app.metrics.kpi import DecisionLatency, calculate_kpis
from app.models import InventoryItem, Order, Rider
from app.models.base import utc_now
from app.optimization.config import OptimizationConfig
from app.optimization.geo_grid import GeoGridIndex
from app.optimization.rider_matching import RiderOption
from app.optimization.store_scoring import stock_coverage_ratio, store_rejections
from app.schemas.common import Coordinate
from app.schemas.simulation import (
    MAX_RAIN_MULTIPLIER,
    DisruptionAdaptation,
    DisruptionEvent,
    KpiSnapshot,
    ScheduledDisruption,
    SimulationDispatch,
    SimulationScenario,
)
from app.services.dispatch_service import DispatchCycle
from app.services.dispatch_snapshot import DispatchSnapshot

from .generator import SIMULATION_START, ScenarioGenerator, entity_id
from .overflow import OverflowDispatch
from .planning import PlanningMeasurement, SimulationRouting, plan
from .service_areas import owning_store, scenario_service_areas
from .trips import Trip, TripStop

ONLINE = (RiderStatus.AVAILABLE, RiderStatus.ASSIGNED, RiderStatus.ON_DELIVERY)
WORKING = (RiderStatus.ASSIGNED, RiderStatus.ON_DELIVERY)
DISRUPTION_PRIORITY = 0
TRIP_PRIORITY = 1
FLEET_PRIORITY = 2
ARRIVAL_PRIORITY = 3
PLANNING_PRIORITY = 4
PREVIEW_LIMIT = 25


def timestamp(offset: float, started_at: datetime = SIMULATION_START) -> datetime:
    return started_at + timedelta(seconds=offset)


def advance_order(order: Order, *statuses: OrderStatus) -> None:
    for status in statuses:
        validate_order_transition(order.status, status)
        order.status = status


@dataclass
class RiderClock:
    changed_at: float = 0.0
    available_since: float = 0.0
    available_seconds: float = 0.0
    working_seconds: float = 0.0
    on_break: bool = False
    shift_ended: bool = False


@dataclass
class ActiveDisruption:
    config: ScheduledDisruption
    record: DisruptionEvent
    rider_ids: set[UUID] = field(default_factory=set)
    withheld: dict[tuple[UUID, str], int] = field(default_factory=dict)


class SimulationEngine:
    """A single simulation clock and event queue for both dispatch policies."""

    def __init__(
        self,
        scenario: SimulationScenario,
        run_id: UUID,
        mode: DispatchMode,
        *,
        concurrent_orders: int | None = None,
        started_at: datetime = SIMULATION_START,
    ) -> None:
        self.scenario = scenario
        self.run_id = run_id
        self.mode = mode
        self.settings = Settings.model_construct(
            **scenario.optimization_config.model_dump(),
            osrm_enabled=False,
            geo_grid_redis_enabled=False,
        )
        self.config = OptimizationConfig(self.settings, deterministic=True)
        self.started_at = started_at
        self.generator = ScenarioGenerator(scenario, started_at)
        self.data = self.generator.generate(concurrent_orders=concurrent_orders)
        self.duration = scenario.simulation_day_seconds
        self.now = 0.0
        self.grid = GeoGridIndex(self.settings.geo_grid_cell_size_meters)
        # Both policies use the same synthetic road data, independent of external services.
        with httpx.Client() as client:
            provider = routing_provider(self.settings, client, 1.0)
        self.routing = SimulationRouting(provider, self.weather)
        self.routing_mode = RoutingMode.LOCAL_GRAPH
        self.events: list[tuple[float, int, int, Callable[[], None]]] = []
        self.sequence = count()
        self.pending: dict[UUID, Order] = {}
        self.placed: dict[UUID, Order] = {}
        self.demand_counts: Counter[tuple[int, int]] = Counter()
        self.service_areas = scenario_service_areas(scenario)
        self.overflow = (
            OverflowDispatch(run_id, list(self.data.stores), list(self.data.riders.values()))
            if scenario.preset == "simulation_2"
            else None
        )
        self.service_area_owners: dict[UUID, UUID | None] = {}
        self.clocks = {rider_id: RiderClock() for rider_id in self.data.riders}
        self.trips: dict[UUID, Trip] = {}
        self.first_etas: dict[UUID, datetime] = {}
        self.completed_distance = 0.0
        self.traversed_distance = 0.0
        self.measurements: list[PlanningMeasurement] = []
        self.dispatch_sample: SimulationDispatch | None = None
        self.events_by_id: dict[UUID, DisruptionEvent] = {}
        self.changed_disruptions: set[UUID] = set()
        self.active: dict[UUID, ActiveDisruption] = {}
        self.occurrences: Counter[str] = Counter()
        self.replan = False
        self.replan_causes: list[DisruptionEvent] = []
        self.refreshed_routes: set[UUID] = set()
        self.refreshed_orders: set[UUID] = set()
        for index, disruption in enumerate(scenario.disruptions):
            self.schedule_disruption(disruption, uuid5(run_id, f"scheduled/{index}"), "scheduled")
        for spec in scenario.riders:
            rider = self.data.riders[spec.rider_id]
            self.push(
                spec.shift_starts_at_seconds, FLEET_PRIORITY, lambda rider=rider: self.free(rider)
            )
            shift_end = spec.shift_starts_at_seconds + self.settings.rider_max_shift_seconds
            self.push(shift_end, FLEET_PRIORITY, lambda rider=rider: self.end_shift(rider))
            self.schedule_break(rider, spec.shift_starts_at_seconds)
        self.schedule_orders(self.data.orders)
        self.push(0, PLANNING_PRIORITY, self.periodic)

    def timestamp(self, offset: float) -> datetime:
        return timestamp(offset, self.started_at)

    def push(self, at: float, priority: int, callback: Callable[[], None]) -> None:
        if at <= self.duration:
            heappush(self.events, (at, priority, next(self.sequence), callback))

    def advance(self, until: float, *, inclusive: bool = False) -> None:
        if not self.now <= until <= self.duration:
            raise ValueError("Simulation time must advance within the scenario window")
        while self.events:
            event_time = self.events[0][0]
            if event_time > until or (event_time == until and not inclusive):
                break
            self.now = event_time
            while self.events and self.events[0][0] == event_time:
                heappop(self.events)[-1]()
            if self.replan and self.now < self.duration:
                self.replan = False
                self.dispatch()
        self.now = until

    def schedule_orders(self, orders: list[Order]) -> None:
        for order in orders:
            self.push(
                (order.placed_at - self.started_at).total_seconds(),
                ARRIVAL_PRIORITY,
                lambda order=order: self.arrive(order),
            )

    def arrive(self, order: Order) -> None:
        location = Coordinate.model_validate(order.customer_location)
        if order.id not in self.placed:
            self.demand_counts[self.grid.cell_at(location)] += 1
        if self.service_areas:
            self.service_area_owners[order.id] = owning_store(location, self.service_areas)
        self.placed[order.id] = self.pending[order.id] = order
        if self.mode == DispatchMode.BASELINE or order.priority in (
            OrderPriority.HIGH,
            OrderPriority.URGENT,
        ):
            self.replan = True

    def periodic(self) -> None:
        self.replan = True
        self.push(
            self.now + self.settings.reoptimization_interval_seconds,
            PLANNING_PRIORITY,
            self.periodic,
        )

    def change_status(self, rider: Rider, status: RiderStatus) -> None:
        if rider.status == status:
            return
        clock = self.clocks[rider.id]
        elapsed = self.now - clock.changed_at
        if rider.status in ONLINE:
            clock.available_seconds += elapsed
        if rider.status in WORKING:
            clock.working_seconds += elapsed
        rider.status = status
        clock.changed_at = self.now
        if status == RiderStatus.AVAILABLE:
            clock.available_since = self.now
            self.replan = True

    def free(self, rider: Rider) -> None:
        clock = self.clocks[rider.id]
        if rider.id in self.trips:
            return
        if (
            clock.shift_ended
            or (
                rider.on_shift_since is not None and self.timestamp(self.now) < rider.on_shift_since
            )
            or any(rider.id in disruption.rider_ids for disruption in self.active.values())
        ):
            status = RiderStatus.OFFLINE
        else:
            status = RiderStatus.ON_BREAK if clock.on_break else RiderStatus.AVAILABLE
        self.change_status(rider, status)

    def end_shift(self, rider: Rider) -> None:
        self.clocks[rider.id].shift_ended = True
        self.free(rider)

    def schedule_break(self, rider: Rider, start: float) -> None:
        due = start + self.settings.rider_max_work_before_break_seconds
        rider.break_due_at = self.timestamp(due)
        self.push(due, FLEET_PRIORITY, lambda: self.start_break(rider))

    def start_break(self, rider: Rider) -> None:
        clock = self.clocks[rider.id]
        if clock.shift_ended:
            return
        if rider.id in self.trips:
            raise RuntimeError("A committed route exceeded its protected break limit")
        clock.on_break = True
        self.free(rider)
        self.push(
            self.now + self.settings.rider_break_duration_seconds,
            FLEET_PRIORITY,
            lambda: self.end_break(rider),
        )

    def end_break(self, rider: Rider) -> None:
        self.clocks[rider.id].on_break = False
        if not self.clocks[rider.id].shift_ended:
            self.schedule_break(rider, self.now)
            self.free(rider)

    def available_stock(self) -> dict[UUID, dict[str, int]]:
        hidden: dict[tuple[UUID, str], int] = {}
        for disruption in self.active.values():
            for key, quantity in disruption.withheld.items():
                hidden[key] = max(hidden.get(key, 0), quantity)
        return {
            store_id: {
                sku: max(0, item.available_quantity - hidden.get((store_id, sku), 0))
                for sku, item in inventory.items()
            }
            for store_id, inventory in self.data.stock.items()
        }

    def stock_view(self) -> dict[UUID, dict[str, InventoryItem]]:
        return {
            store_id: {
                sku: InventoryItem(
                    store_id=store_id,
                    sku_id=sku,
                    available_quantity=quantity,
                    reserved_quantity=0,
                )
                for sku, quantity in inventory.items()
            }
            for store_id, inventory in self.available_stock().items()
        }

    def dispatch(self) -> None:
        started_at = utc_now()
        started = perf_counter()
        before = self.routing.route_calls, len(self.routing.cache), self.routing.provider_seconds
        now = self.timestamp(self.now)
        expired_orders = [
            order_id for order_id, order in self.pending.items() if order.sla_deadline_at <= now
        ]
        for order_id in expired_orders:
            advance_order(self.pending.pop(order_id), OrderStatus.CANCELLED)
        available = {
            key: rider
            for key, rider in self.data.riders.items()
            if rider_is_eligible(rider, now, self.settings)
        }
        assigned = 0
        adapted_orders: list[UUID] = []
        adapted_routes: list[UUID] = []
        if self.pending and (available or self.overflow is not None):
            stock = self.stock_view()
            snapshot = DispatchSnapshot(
                list(self.pending.values()), self.data.stores, available, stock, []
            )
            cycle = DispatchCycle(
                snapshot,
                GeoGridIndex(self.grid.cell_size_meters),
                self.routing,
                self.config,
                self.mode,
                now,
                required_store_by_order={} if self.overflow else self.service_area_owners,
            )

            def commit(option: RiderOption, dispatch: SimulationDispatch) -> bool:
                if not self.accept(option, dispatch, stock):
                    return False
                if self.replan_causes:
                    adapted_orders.extend(dispatch.route.order_ids)
                    adapted_routes.append(dispatch.route.id)
                return True

            solver, status, fallback, assigned = plan(
                cycle,
                {key: self.clocks[key].available_since for key in available},
                commit,
                started,
                self.overflow,
            )
            self.measurements.append(
                PlanningMeasurement(
                    len(snapshot.orders),
                    len(snapshot.stores),
                    len(available),
                    perf_counter() - started,
                    solver,
                    self.routing.provider_seconds - before[2],
                    self.routing.route_calls - before[0],
                    len(self.routing.cache) - before[1],
                    status,
                    fallback,
                    assigned,
                    started_at,
                    utc_now(),
                )
            )
        for record in self.replan_causes:
            self.adapt(
                record,
                f"Replanned with current constraints and assigned {assigned} orders.",
                orders=adapted_orders,
                routes=adapted_routes,
            )
        self.replan_causes.clear()

    def accept(
        self,
        option: RiderOption,
        dispatch: SimulationDispatch,
        stock: dict[UUID, dict[str, InventoryItem]],
    ) -> bool:
        rider, store = option.rider, option.task.store
        route = dispatch.route
        orders = [self.pending[order_id] for order_id in route.order_ids]
        if (
            self.service_areas
            and self.overflow is None
            and any(self.service_area_owners.get(order.id) != store.id for order in orders)
        ):
            return False
        needed: Counter[str] = Counter()
        for order in orders:
            needed.update({item.sku_id: item.quantity for item in order.items})
        inventory = stock[store.id]
        quantities = {sku: item.available_quantity for sku, item in inventory.items()}
        if store_rejections(
            store,
            min(stock_coverage_ratio(order, quantities) for order in orders),
            store.current_load + len(orders) - 1,
        ) or any(quantity > quantities.get(sku, 0) for sku, quantity in needed.items()):
            return False
        stops = [TripStop(Coordinate.model_validate(store.location), None)]
        stops.extend(
            TripStop(stop.location, stop.order_id)
            for stop in route.stops
            if stop.stop_type == StopType.DELIVERY
        )
        guarded = self.safety_duration(rider, stops)
        if not rider_is_eligible(
            rider,
            self.timestamp(self.now),
            self.settings,
            order_count=len(orders),
            expected_work_seconds=ceil(guarded),
        ):
            return False
        for sku, quantity in needed.items():
            self.data.stock[store.id][sku].available_quantity -= quantity
            stock[store.id][sku].available_quantity -= quantity
            if self.overflow and stock[store.id][sku].available_quantity == 0:
                self.overflow.alert_stockout(
                    store,
                    sku,
                    self.timestamp(self.now),
                    route.id,
                    orders[0] if len(orders) == 1 else None,
                )
        store.current_load += len(orders)
        rider.current_order_count += len(orders)
        self.change_status(rider, RiderStatus.ASSIGNED)
        for order, eta in zip(orders, dispatch.eta_predictions, strict=True):
            del self.pending[order.id]
            order.assigned_store_id = store.id
            advance_order(
                order,
                OrderStatus.ACCEPTED,
                OrderStatus.PICKING,
                OrderStatus.READY_FOR_DISPATCH,
                OrderStatus.ASSIGNED,
            )
            order.assigned_rider_id = rider.id
            order.route_plan_id = route.id
            self.first_etas[order.id] = eta.predicted_eta_at
        trip = Trip(rider, dispatch, stops, self.now)
        self.trips[rider.id] = trip
        if self.dispatch_sample is None or len(route.order_ids) >= len(
            self.dispatch_sample.route.order_ids
        ):
            self.dispatch_sample = dispatch
        self.routing_mode = (
            RoutingMode.SIMULATED_ESTIMATE
            if route.routing_mode == RoutingMode.SIMULATED_ESTIMATE
            else self.routing_mode
        )
        self.move(trip)
        return True

    def safety_duration(self, rider: Rider, stops: list[TripStop]) -> float:
        origin = Coordinate.model_validate(rider.current_location)
        elapsed = 0.0
        worst_rain = max(MAX_RAIN_MULTIPLIER, self.settings.routing_rain_multiplier)
        for stop in stops:
            elapsed += self.routing.dry_route(origin, stop.location).duration_seconds * worst_rain
            elapsed = (
                max(elapsed, self.settings.dispatch_picking_seconds)
                if stop.order_id is None
                else (elapsed + self.settings.dispatch_dropoff_service_seconds)
            )
            origin = stop.location
        return elapsed

    def move(self, trip: Trip) -> None:
        trip.begin_travel(self.now, self.routing)
        self.schedule_stage(trip)

    def schedule_stage(self, trip: Trip) -> None:
        trip.generation += 1
        generation = trip.generation
        self.push(trip.due, TRIP_PRIORITY, lambda: self.finish_stage(trip, generation))

    def finish_stage(self, trip: Trip, generation: int) -> None:
        if trip.generation != generation:
            return
        rider, stop = trip.rider, trip.stop
        if trip.moving:
            self.traversed_distance += trip.consume(self.now)
            rider.latitude, rider.longitude = stop.location.latitude, stop.location.longitude
            trip.moving = False
            trip.multiplier = 1
            trip.remaining_seconds = (
                trip.with_service(
                    stop,
                    self.now,
                    self.settings.dispatch_picking_seconds,
                    self.settings.dispatch_dropoff_service_seconds,
                )
                - self.now
            )
            self.schedule_stage(trip)
            return
        route = trip.dispatch.route
        if stop.order_id is None:
            self.data.stores[route.store_id].current_load -= len(route.order_ids)
            self.change_status(rider, RiderStatus.ON_DELIVERY)
            for order_id in route.order_ids:
                advance_order(
                    self.placed[order_id], OrderStatus.PICKED_UP, OrderStatus.OUT_FOR_DELIVERY
                )
            self.replan = True
        else:
            order = self.placed[stop.order_id]
            advance_order(order, OrderStatus.DELIVERED)
            order.delivered_at = self.timestamp(self.now)
            self.completed_distance += trip.distance_since_delivery
            trip.distance_since_delivery = 0
            rider.current_order_count -= 1
        trip.index += 1
        if trip.index < len(trip.stops):
            self.move(trip)
        else:
            del self.trips[rider.id]
            rider.workload_seconds_today += ceil(self.now - trip.started)
            self.free(rider)

    def weather(self, origin: Coordinate, destination: Coordinate) -> float:
        multiplier = self.settings.routing_rain_multiplier
        for event in self.active.values():
            disruption = event.config
            if disruption.disruption_type != DisruptionType.RAIN:
                continue
            if not disruption.cell_ids or any(
                self.generator.cell_id(point) in disruption.cell_ids
                for point in (origin, destination)
            ):
                multiplier = max(multiplier, disruption.multiplier or 1)
        return multiplier

    def refresh_weather(self, record: DisruptionEvent) -> None:
        affected_orders, affected_routes = [], []
        for trip in self.trips.values():
            if trip.moving:
                new_multiplier = self.weather(trip.location, trip.stop.location)
                if trip.multiplier != new_multiplier:
                    self.traversed_distance += trip.consume(self.now)
                    trip.multiplier = new_multiplier
                    self.schedule_stage(trip)
            updated = {
                stop.order_id: self.timestamp(at)
                for stop, at in trip.projected_stops(
                    self.now,
                    self.routing,
                    self.settings.dispatch_picking_seconds,
                    self.settings.dispatch_dropoff_service_seconds,
                )
            }
            changed = []
            for stop in trip.dispatch.route.stops:
                order_id = stop.order_id if stop.stop_type == StopType.DELIVERY else None
                if order_id in updated and updated[order_id] != stop.estimated_arrival_at:
                    stop.estimated_arrival_at = updated[order_id]
                    if order_id is not None:
                        changed.append(order_id)
            for eta in trip.dispatch.eta_predictions:
                if eta.order_id in changed:
                    eta.predicted_eta_at = updated[eta.order_id]
                    eta.calculated_at = self.timestamp(self.now)
                    eta.eta_seconds = (eta.predicted_eta_at - eta.calculated_at).total_seconds()
            if changed:
                route = trip.dispatch.route
                route.total_duration_seconds = (
                    route.stops[-1].estimated_arrival_at - route.created_at
                ).total_seconds()
                affected_orders.extend(changed)
                affected_routes.append(route.id)
        self.refreshed_orders.update(affected_orders)
        self.refreshed_routes.update(affected_routes)
        self.adapt(
            record,
            "Recalculated travel and ETA for affected active routes.",
            orders=affected_orders,
            routes=affected_routes,
        )

    def schedule_disruption(self, event: ScheduledDisruption, event_id: UUID, trigger: str) -> None:
        record = DisruptionEvent(
            **event.model_dump(),
            id=event_id,
            run_id=self.run_id,
            trigger=trigger,
            action_taken="Queued for application.",
            occurred_at=self.timestamp(event.starts_at_seconds),
            adaptations=[],
        )
        self.push(
            event.starts_at_seconds, DISRUPTION_PRIORITY, lambda: self.activate(event, record)
        )

    def activate(self, event: ScheduledDisruption, record: DisruptionEvent) -> None:
        assert event.duration_seconds is not None and event.multiplier is not None
        self.events_by_id[record.id] = record
        state = ActiveDisruption(event, record)
        self.active[record.id] = state
        riders = self.data.riders
        if event.disruption_type == DisruptionType.RAIN:
            self.refresh_weather(record)
        elif event.disruption_type == DisruptionType.DEMAND_SURGE:
            key = event.model_dump_json()
            orders = self.generator.surge_orders(event, self.occurrences[key])
            self.occurrences[key] += 1
            self.schedule_orders(orders)
            self.adapt(
                record,
                f"Scheduled {len(orders)} additional seeded orders in the requested window.",
                orders=[order.id for order in orders],
            )
        elif event.disruption_type == DisruptionType.RIDER_SHORTAGE:
            targets = sorted(event.affected_entity_ids or riders)
            rng = Random(entity_id(self.scenario.random_seed, event.model_dump_json()).int)
            state.rider_ids.update(rng.sample(targets, ceil(len(targets) * event.multiplier)))
            for rider_id in sorted(state.rider_ids):
                self.free(riders[rider_id])
            self.adapt(
                record,
                "Removed targeted riders from new assignments. Active trips can finish.",
                entities=sorted(state.rider_ids),
            )
        else:
            stores = event.affected_entity_ids or [self.scenario.stores[0].store_id]
            skus = event.sku_ids or self.generator.skus[:3]
            before = self.available_stock() if self.overflow else {}
            for store_id in stores:
                for sku in skus:
                    item = self.data.stock[store_id].get(sku)
                    if item is None:
                        continue
                    state.withheld[store_id, sku] = ceil(
                        item.available_quantity * (1 - event.multiplier)
                    )
            if self.overflow:
                remaining = self.available_stock()
                for store_id, sku in state.withheld:
                    if before[store_id][sku] > 0 and remaining[store_id][sku] == 0:
                        self.overflow.alert_stockout(
                            self.data.stores[store_id], sku, self.timestamp(self.now), record.id
                        )
            affected = [
                order.id
                for order in self.pending.values()
                if any(item.sku_id in skus for item in order.items)
            ]
            self.adapt(
                record,
                f"Withheld stock for {len(skus)} SKU(s). Preserved committed inventory.",
                orders=affected,
                entities=stores,
            )
        self.replan = True
        self.replan_causes.append(record)
        self.push(
            self.now + event.duration_seconds,
            DISRUPTION_PRIORITY,
            lambda: self.end_disruption(state),
        )

    def end_disruption(self, state: ActiveDisruption) -> None:
        del self.active[state.record.id]
        for rider_id in sorted(state.rider_ids):
            self.free(self.data.riders[rider_id])
        self.adapt(
            state.record, "Disruption window ended. Released remaining temporary restrictions."
        )
        if state.config.disruption_type == DisruptionType.RAIN:
            self.refresh_weather(state.record)
        self.replan = True
        self.replan_causes.append(state.record)

    def adapt(
        self,
        record: DisruptionEvent,
        action: str,
        *,
        orders: list[UUID] | None = None,
        routes: list[UUID] | None = None,
        entities: list[UUID] | None = None,
    ) -> None:
        if not record.adaptations:
            record.action_taken = action
        record.adaptations.append(
            DisruptionAdaptation(
                occurred_at=self.timestamp(self.now),
                action_taken=action,
                affected_order_ids=(orders or [])[:PREVIEW_LIMIT],
                affected_route_plan_ids=(routes or [])[:PREVIEW_LIMIT],
                affected_entity_ids=entities or [],
                affected_order_count=len(orders or []),
            )
        )
        self.changed_disruptions.add(record.id)

    def kpis(self) -> KpiSnapshot:
        available = working = 0.0
        for key, clock in self.clocks.items():
            status = self.data.riders[key].status
            elapsed = self.now - clock.changed_at
            available += clock.available_seconds + (elapsed if status in ONLINE else 0)
            working += clock.working_seconds + (elapsed if status in WORKING else 0)
        partial_distance = sum(
            trip.remaining_distance_at(self.now) for trip in self.trips.values() if trip.moving
        )
        return calculate_kpis(
            at=self.timestamp(self.now),
            orders=self.placed.values(),
            first_etas=self.first_etas,
            completed_distance_meters=self.completed_distance,
            traversed_distance_meters=self.traversed_distance + partial_distance,
            working_seconds=working,
            available_seconds=available,
            latencies=[
                DecisionLatency(sample.decision_latency_seconds, sample.order_count)
                for sample in self.measurements
            ],
            config=self.scenario.optimization_config,
        )
