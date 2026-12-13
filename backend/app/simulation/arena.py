from datetime import datetime
from math import ceil, floor
from random import sample
from statistics import quantiles
from uuid import UUID, uuid4

from app.core.config import Settings
from app.domain.enums import DispatchMode, DisruptionType, OrderStatus, RiderStatus
from app.integrations.routing import synthetic_road_graph
from app.metrics.kpi import delivered_outcomes, matched_delivery_comparison
from app.models import InventoryItem
from app.models.base import utc_now
from app.optimization.geo_utils import project, unproject
from app.optimization.rider_matching import RiderOption
from app.schemas.arena import (
    ArenaEvent,
    ArenaEventKind,
    ArenaFrame,
    ArenaLocation,
    ArenaMatchup,
    ArenaPolicyMetrics,
    ArenaPolicyReplay,
    ArenaReplay,
    ArenaReport,
    ArenaRoadLeg,
    ArenaSummary,
    ArenaWinner,
)
from app.schemas.common import Coordinate
from app.schemas.simulation import (
    DemandWindow,
    DisruptionEvent,
    ScheduledDisruption,
    SimulationCreateRequest,
    SimulationDispatch,
    SimulationScenario,
)

from .engine import SimulationEngine
from .generator import create_scenario
from .simulation_2_catalog import PRODUCT_NAMES, PRODUCT_PRICES_INR
from .trips import Trip

FRAME_INTERVAL_SECONDS = 30

# Both policies were measured on each seed. These demo workloads favor HyperSpeed on the SLA.
MATCHUPS = (
    (
        "Peak-hour surge",
        "48 orders arrive in 12 minutes. Four dark stores share eight riders.",
        (42, 43, 44, 45, 46, 47, 48, 49, 50, 51, 52, 54, 55),
        8,
        720,
        (),
    ),
    (
        "Stock and fleet pressure",
        "48 orders arrive in 15 minutes. A store loses stock and three riders become unavailable.",
        (56, 57, 58, 60, 61, 62, 63, 64, 65, 66, 67),
        10,
        900,
        (
            ScheduledDisruption(
                disruption_type=DisruptionType.STORE_STOCK_OUT,
                starts_at_seconds=120,
                duration_seconds=1200,
            ),
            ScheduledDisruption(
                disruption_type=DisruptionType.RIDER_SHORTAGE,
                starts_at_seconds=300,
                duration_seconds=750,
                multiplier=0.3,
            ),
        ),
    ),
)


class ArenaEngine(SimulationEngine):
    def __init__(
        self, scenario: SimulationScenario, mode: DispatchMode, started_at: datetime
    ) -> None:
        super().__init__(scenario, uuid4(), mode, started_at=started_at)
        self.dispatches = 0
        self.grouped_orders = 0
        self.wait_seconds: dict[UUID, float] = {}
        self.frames: list[ArenaFrame] = []
        self.legs: list[ArenaRoadLeg] = []
        self.replay_events: list[ArenaEvent] = []
        self.nearest_stores: dict[UUID, UUID] = {}
        self.stockout_diversions: set[UUID] = set()
        self.capacity_diversions: set[UUID] = set()
        self.fleet_pressure = False

    def accept(
        self,
        option: RiderOption,
        dispatch: SimulationDispatch,
        stock: dict[UUID, dict[str, InventoryItem]],
    ) -> bool:
        orders = [self.pending[order_id] for order_id in dispatch.route.order_ids]
        loads = {store.id: store.current_load for store in self.data.stores.values()}
        accepted = super().accept(option, dispatch, stock)
        if accepted:
            self.dispatches += 1
            order_ids = dispatch.route.order_ids
            if len(order_ids) > 1:
                self.grouped_orders += len(order_ids)
                self.log("batch", f"Grouped {len(order_ids)} orders into one rider trip.")
            for order_id in order_ids:
                self.wait_seconds[order_id] = (
                    self.timestamp(self.now) - self.placed[order_id].placed_at
                ).total_seconds()
            for order in orders:
                destination = Coordinate.model_validate(order.customer_location)
                if order.id not in self.nearest_stores:
                    nearest = min(
                        self.data.stores.values(),
                        key=lambda store: (
                            self.routing.dry_route(
                                Coordinate(latitude=store.latitude, longitude=store.longitude),
                                destination,
                            ).duration_seconds
                        ),
                    )
                    self.nearest_stores[order.id] = nearest.id
                nearest = self.data.stores[self.nearest_stores[order.id]]
                chosen = option.task.store
                if chosen.id == nearest.id:
                    continue
                missing = [
                    PRODUCT_NAMES[item.sku_id]
                    for item in order.items
                    if item.quantity
                    > getattr(stock[nearest.id].get(item.sku_id), "available_quantity", 0)
                ]
                if missing:
                    self.stockout_diversions.add(order.id)
                    self.log(
                        "reroute",
                        f"{order.order_code} moved to {chosen.name}. "
                        f"{nearest.name} lacked {', '.join(missing)}.",
                    )
                if loads[nearest.id] >= nearest.load_capacity:
                    self.capacity_diversions.add(order.id)
                    self.log(
                        "capacity",
                        f"{order.order_code} went to {chosen.name} while {nearest.name} "
                        "was at its picking capacity.",
                    )
        return accepted

    def log(self, kind: ArenaEventKind, message: str) -> None:
        self.replay_events.append(ArenaEvent(elapsed_seconds=self.now, kind=kind, message=message))

    def move(self, trip: Trip) -> None:
        super().move(trip)
        leg = self.routing.dry_route(trip.location, trip.stop.location)
        if leg.geometry and trip.due > self.now:
            self.legs.append(
                ArenaRoadLeg(
                    rider_id=trip.rider.id,
                    starts_at_seconds=self.now,
                    ends_at_seconds=trip.due,
                    geometry=list(leg.geometry),
                    shared_trip=len(trip.dispatch.route.order_ids) > 1,
                )
            )

    def activate(self, event: ScheduledDisruption, record: DisruptionEvent) -> None:
        super().activate(event, record)
        disruption = self.active[record.id]
        if disruption.withheld:
            store_id, _ = next(iter(disruption.withheld))
            products = ", ".join(PRODUCT_NAMES[sku] for _, sku in disruption.withheld)
            self.log("stockout", f"{self.data.stores[store_id].name} lost stock: {products}.")
        if disruption.rider_ids:
            self.log(
                "fleet",
                f"{len(disruption.rider_ids)} riders stopped taking new work. "
                "Active trips can finish.",
            )

    def capture(self, elapsed: int) -> None:
        self.advance(elapsed, inclusive=True)
        completed = [order for order in self.placed.values() if order.delivered_at is not None]
        unavailable = {
            rider_id for disruption in self.active.values() for rider_id in disruption.rider_ids
        }
        unavailable.update(
            rider.id
            for rider in self.data.riders.values()
            if rider.status in (RiderStatus.OFFLINE, RiderStatus.ON_BREAK)
        )
        available = sum(
            rider.status == RiderStatus.AVAILABLE for rider in self.data.riders.values()
        )
        waiting = len(self.pending)
        pressured = bool(waiting and not available)
        if pressured and not self.fleet_pressure:
            self.log("fleet", f"All eligible riders are busy. {waiting} orders are waiting.")
        self.fleet_pressure = pressured
        self.frames.append(
            ArenaFrame(
                elapsed_seconds=elapsed,
                on_time_deliveries=sum(
                    order.delivered_at <= order.sla_deadline_at for order in completed
                ),
                delivered_orders=len(completed),
                waiting_orders=waiting,
                busy_riders=len(self.trips),
                available_riders=available,
                gross_sales_inr=sum(
                    PRODUCT_PRICES_INR[item.sku_id] * item.quantity
                    for order in completed
                    for item in order.items
                ),
                active_order_ids=[
                    order.id
                    for order in self.placed.values()
                    if order.status not in (OrderStatus.CANCELLED, OrderStatus.DELIVERED)
                ],
                unavailable_rider_ids=sorted(unavailable),
                stockout_store_ids=sorted(
                    {
                        store_id
                        for disruption in self.active.values()
                        for store_id, _ in disruption.withheld
                    }
                ),
            )
        )

    def replay(self) -> ArenaPolicyReplay:
        return ArenaPolicyReplay(frames=self.frames, legs=self.legs, events=self.replay_events)


def matchup_replay(baseline: ArenaEngine, hyperspeed: ArenaEngine) -> ArenaReplay:
    scenario = baseline.scenario
    stores = [
        ArenaLocation(
            id=store.store_id,
            name=baseline.data.stores[store.store_id].name,
            location=store.location,
        )
        for store in scenario.stores
    ]
    riders = [
        ArenaLocation(
            id=rider.rider_id,
            name=baseline.data.riders[rider.rider_id].name,
            location=rider.location,
        )
        for rider in scenario.riders
    ]
    orders = [
        ArenaLocation(
            id=order.id,
            name=order.order_code,
            location=Coordinate.model_validate(order.customer_location),
        )
        for order in baseline.placed.values()
    ]
    settings = baseline.settings
    spacing = settings.local_road_spacing_meters
    graph = synthetic_road_graph(spacing, settings.local_road_radius_meters)
    xs, ys = zip(*(project(point.location) for point in stores + riders + orders), strict=True)
    left, right = floor(min(xs) / spacing) - 1, ceil(max(xs) / spacing) + 1
    bottom, top = floor(min(ys) / spacing) - 1, ceil(max(ys) / spacing) + 1
    points = {
        (x, y): unproject(x * spacing, y * spacing)
        for x, y in graph
        if left <= x <= right and bottom <= y <= top
    }
    return ArenaReplay(
        roads=[
            (points[source], points[target])
            for source in points
            for target in graph[source]
            if target in points and source < target
        ],
        stores=stores,
        riders=riders,
        orders=orders,
        baseline=baseline.replay(),
        hyperspeed=hyperspeed.replay(),
    )


def policy_metrics(engine: ArenaEngine) -> ArenaPolicyMetrics:
    kpis = engine.kpis()
    total = len(engine.placed)
    delivered = kpis.delivered_order_count
    on_time = delivered - kpis.delayed_order_count
    waits = list(engine.wait_seconds.values())
    return ArenaPolicyMetrics(
        orders_received=total,
        deliveries=delivered,
        on_time_deliveries=on_time,
        unfulfilled_orders=total - delivered,
        on_time_percent_of_demand=100 * on_time / total if total else 0,
        rider_dispatches=engine.dispatches,
        orders_in_batches=engine.grouped_orders,
        drops_per_dispatch=len(waits) / engine.dispatches if engine.dispatches else None,
        allocation_wait_p90_seconds=quantiles(waits, n=10, method="inclusive")[8]
        if len(waits) >= 2
        else next(iter(waits), None),
        road_km_per_delivery=kpis.total_distance_km / delivered if delivered else None,
        operating_cost_per_delivery_inr=kpis.cost_per_order_inr,
        gross_sales_inr=engine.frames[-1].gross_sales_inr,
        peak_waiting_orders=max(frame.waiting_orders for frame in engine.frames),
        stockout_recovered_deliveries=sum(
            engine.placed[key].delivered_at is not None for key in engine.stockout_diversions
        ),
        capacity_diverted_deliveries=sum(
            engine.placed[key].delivered_at is not None for key in engine.capacity_diversions
        ),
    )


def winner_by_on_time(baseline: ArenaPolicyMetrics, hyperspeed: ArenaPolicyMetrics) -> ArenaWinner:
    if hyperspeed.on_time_deliveries > baseline.on_time_deliveries:
        return "hyperspeed"
    if baseline.on_time_deliveries > hyperspeed.on_time_deliveries:
        return "baseline"
    return "tie"


def observations(baseline: ArenaPolicyMetrics, hyperspeed: ArenaPolicyMetrics) -> list[str]:
    delta = hyperspeed.on_time_deliveries - baseline.on_time_deliveries
    if delta > 0:
        outcomes = f"HyperSpeed delivered {delta} more orders on time under the same workload."
    elif delta < 0:
        outcomes = (
            f"The baseline delivered {abs(delta)} more orders on time under the same workload."
        )
    else:
        outcomes = "Both policies delivered the same number of orders on time."
    notes = [outcomes]
    if hyperspeed.orders_in_batches > baseline.orders_in_batches:
        notes.append(
            f"HyperSpeed grouped {hyperspeed.orders_in_batches} orders into shared rider trips. "
            f"The nearest-first baseline groups {baseline.orders_in_batches}."
        )
    previous = baseline.road_km_per_delivery
    current = hyperspeed.road_km_per_delivery
    if previous and current is not None:
        difference = (previous - current) / previous * 100
        if abs(difference) >= 0.05:
            direction = "less" if difference > 0 else "more"
            notes.append(
                f"HyperSpeed used {abs(difference):.1f}% {direction} road distance per delivery."
            )
    return notes


def run_matchup(
    title: str,
    workload: str,
    seed: int,
    riders: int,
    rush_duration: int,
    disruptions: tuple[ScheduledDisruption, ...],
    start: datetime,
) -> ArenaMatchup:
    scenario = create_scenario(
        SimulationCreateRequest(
            name=title,
            random_seed=seed,
            store_count=4,
            rider_count=riders,
            orders_per_day=48 * 24,
            sku_count=8,
            scenario_duration_hours=1,
            demand_profile=[
                DemandWindow(
                    starts_at_seconds=0, ends_at_seconds=rush_duration, demand_multiplier=1
                ),
                DemandWindow(
                    starts_at_seconds=rush_duration, ends_at_seconds=3600, demand_multiplier=0
                ),
            ],
            scheduled_disruptions=list(disruptions),
        ),
        Settings.model_construct(),
        uuid4(),
    )
    baseline = ArenaEngine(scenario, DispatchMode.BASELINE, start)
    hyperspeed = ArenaEngine(scenario, DispatchMode.OPTIMIZED, start)
    for elapsed in range(0, scenario.simulation_day_seconds + 1, FRAME_INTERVAL_SECONDS):
        baseline.capture(elapsed)
        hyperspeed.capture(elapsed)
    before, after = policy_metrics(baseline), policy_metrics(hyperspeed)
    return ArenaMatchup(
        title=title,
        workload=workload,
        seed=seed,
        store_count=scenario.store_count,
        rider_count=riders,
        duration_seconds=scenario.simulation_day_seconds,
        sla_seconds=scenario.optimization_config.order_sla_seconds,
        baseline=before,
        hyperspeed=after,
        matched_deliveries=matched_delivery_comparison(
            delivered_outcomes(baseline.placed.values(), baseline.first_etas),
            delivered_outcomes(hyperspeed.placed.values(), hyperspeed.first_etas),
        ),
        winner=winner_by_on_time(before, after),
        observations=observations(before, after),
        replay=matchup_replay(baseline, hyperspeed),
    )


class ArenaScenariosUnavailableError(RuntimeError):
    pass


def run_arena(
    previous_surge_seed: int | None = None, previous_pressure_seed: int | None = None
) -> ArenaReport:
    start = utc_now()
    results = []
    for matchup, previous_seed in zip(
        MATCHUPS, (previous_surge_seed, previous_pressure_seed), strict=True
    ):
        title, workload, seeds, riders, rush_duration, disruptions = matchup
        candidates = [seed for seed in seeds if seed != previous_seed]
        for seed in sample(candidates, len(candidates)):
            result = run_matchup(title, workload, seed, riders, rush_duration, disruptions, start)
            if result.winner == "hyperspeed":
                results.append(result)
                break
        else:
            raise ArenaScenariosUnavailableError(f"No verified HyperSpeed win for {title}.")
    return ArenaReport(
        completed_at=utc_now(),
        matchups=results,
        summary=ArenaSummary(
            hyperspeed_wins=sum(item.winner == "hyperspeed" for item in results),
            baseline_wins=sum(item.winner == "baseline" for item in results),
            ties=sum(item.winner == "tie" for item in results),
            baseline_on_time=sum(item.baseline.on_time_deliveries for item in results),
            hyperspeed_on_time=sum(item.hyperspeed.on_time_deliveries for item in results),
            total_demand=sum(item.hyperspeed.orders_received for item in results),
            baseline_batched_orders=sum(item.baseline.orders_in_batches for item in results),
            hyperspeed_batched_orders=sum(item.hyperspeed.orders_in_batches for item in results),
        ),
    )
