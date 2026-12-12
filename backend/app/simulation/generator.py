import re
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from math import ceil, cos, dist, floor, pi, sin
from random import Random
from uuid import NAMESPACE_URL, UUID, uuid5

from app.core.config import Settings
from app.domain.enums import DisruptionType, OrderPriority, OrderStatus, RiderStatus, StoreStatus
from app.models import InventoryItem, Order, OrderItem, Rider, Store
from app.optimization.geo_grid import GeoGridIndex
from app.optimization.geo_utils import project, unproject
from app.schemas.common import Coordinate
from app.schemas.simulation import (
    DemandWindow,
    DisruptionRequest,
    OptimizationConfigSnapshot,
    ScheduledDisruption,
    SimulationCreateRequest,
    SimulationRider,
    SimulationScenario,
    SimulationStore,
)

from .service_areas import (
    DISTINCT_ASSORTMENTS_ALGORITHM_VERSION,
    EXPANDED_STOCK_ALGORITHM_VERSION,
    LIVE_STOCK_ALGORITHM_VERSION,
    SERVICE_AREA_ALGORITHM_VERSION,
    SPREAD_ORDERS_ALGORITHM_VERSIONS,
    STAGGERED_DEMAND_ALGORITHM_VERSION,
    owning_store,
    scenario_service_areas,
)
from .simulation_2_catalog import (
    MANGO_SKU,
    MILK_SKU,
    PRODUCT_NAMES,
    RIDER_NAMES,
    STORE_ASSORTMENT_EXCLUSIONS,
)

DAY_SECONDS = 86_400
SIMULATION_START = datetime(2026, 12, 5, 18, 30, tzinfo=UTC)
CONFIG_VERSION = "phase4-1"
ALGORITHM_VERSION = SERVICE_AREA_ALGORITHM_VERSION
SUPPORTED_ALGORITHM_VERSIONS = (*SPREAD_ORDERS_ALGORITHM_VERSIONS, ALGORITHM_VERSION, "phase4-1")
SIMULATION_2_STORES = ((3300, 2000), (-3000, 1800), (150, -3100))
SIMULATION_2_ARRIVALS = (
    (15, 0),
    (30, 0),
    (31, 0),
    (32, 0),
    (120, 1),
    (121, 1),
    (122, 1),
    (260, 2),
    (480, 0),
    (540, 1),
    (720, 2),
    (880, 0),
    (990, 1),
    (1080, 2),
    (1250, 0),
    (1450, 1),
    (1600, 2),
    (1830, 0),
    (2000, 1),
    (2170, 2),
)
SIMULATION_2_STAGGERED_OFFSETS = (
    15,
    30,
    31,
    32,
    120,
    121,
    122,
    330,
    650,
    1030,
    1390,
    1760,
    2110,
    2470,
    2880,
    3250,
    3650,
    4070,
    4620,
    5150,
)
DISRUPTION_DEFAULTS = {
    DisruptionType.DEMAND_SURGE: (3600, 1.8),
    DisruptionType.RAIN: (2700, 1.45),
    DisruptionType.RIDER_SHORTAGE: (3600, 0.3),
    DisruptionType.STORE_STOCK_OUT: (5400, 0.0),
}


def entity_id(seed: int, key: str) -> UUID:
    return uuid5(NAMESPACE_URL, f"hyperspeed/{CONFIG_VERSION}/{seed}/{key}")


def sku_ids(count: int) -> list[str]:
    return [f"SKU-{index:03}" for index in range(1, count + 1)]


def simulation_store_identity(index: int) -> tuple[str, str]:
    return f"SIM-S{index + 1:03}", f"Bengaluru Dark Store {index + 1}"


def normalize_disruption(request: DisruptionRequest, offset: int) -> ScheduledDisruption:
    duration, multiplier = DISRUPTION_DEFAULTS[request.disruption_type]
    if request.disruption_type == DisruptionType.RIDER_SHORTAGE and request.affected_entity_ids:
        multiplier = 1
    return ScheduledDisruption(
        disruption_type=request.disruption_type,
        starts_at_seconds=offset,
        duration_seconds=request.duration_seconds or duration,
        multiplier=multiplier if request.multiplier is None else request.multiplier,
        affected_entity_ids=sorted(set(request.affected_entity_ids)),
        cell_ids=sorted(set(request.cell_ids)),
        sku_ids=sorted(set(request.sku_ids)),
    )


def disruption_key(event: ScheduledDisruption) -> tuple[int, str]:
    return event.starts_at_seconds, event.model_dump_json()


def validate_disruption(event: ScheduledDisruption, scenario: SimulationScenario) -> None:
    if event.starts_at_seconds >= scenario.simulation_day_seconds:
        raise ValueError("Disruption must start before the end of the scenario")
    ids = (
        {rider.rider_id for rider in scenario.riders}
        if event.disruption_type == DisruptionType.RIDER_SHORTAGE
        else {store.store_id for store in scenario.stores}
    )
    if set(event.affected_entity_ids) - ids or set(event.sku_ids) - set(
        sku_ids(scenario.sku_count)
    ):
        raise ValueError("Disruption references an entity or SKU outside this scenario")
    prefix = f"grid-{scenario.optimization_config.geo_grid_cell_size_meters}m-"
    for cell_id in event.cell_ids:
        # Grid coordinates are signed integers, such as grid-500m--2-3.
        if not cell_id.startswith(prefix) or not re.fullmatch(
            r"-?\d+--?\d+", cell_id[len(prefix) :]
        ):
            raise ValueError("Invalid cell ID for the scenario grid size")


def create_scenario(
    request: SimulationCreateRequest, settings: Settings, scenario_id: UUID
) -> SimulationScenario:
    seed = (
        settings.simulation_default_random_seed
        if request.random_seed is None
        else request.random_seed
    )
    simulation_2 = request.preset == "simulation_2"
    algorithm_version = STAGGERED_DEMAND_ALGORITHM_VERSION if simulation_2 else ALGORITHM_VERSION
    entity_prefix = "simulation-2/" if simulation_2 else ""
    if simulation_2:
        request = request.model_copy(
            update={
                "name": "Simulation 2",
                "store_count": 3,
                "rider_count": 6,
                "orders_per_day": 240,
                "sku_count": len(PRODUCT_NAMES),
                "scenario_duration_hours": 2,
                "demand_profile": [
                    DemandWindow(starts_at_seconds=0, ends_at_seconds=7200, demand_multiplier=1)
                ],
                "scheduled_disruptions": [],
            }
        )
    duration = 3600 * (
        request.scenario_duration_hours or settings.simulation_default_scenario_duration_hours
    )
    store_count = request.store_count or settings.simulation_default_store_count
    rider_count = request.rider_count or settings.simulation_default_rider_count
    daily_orders = request.orders_per_day or settings.simulation_default_orders_per_day
    sku_count = request.sku_count or settings.simulation_default_sku_count
    rng = Random(seed)
    optimization_config = OptimizationConfigSnapshot.model_validate(
        settings.model_dump(include=set(OptimizationConfigSnapshot.model_fields))
    )
    if simulation_2:
        optimization_config = optimization_config.model_copy(
            update={
                "order_sla_seconds": 4200,
                "local_road_radius_meters": max(
                    12000, optimization_config.local_road_radius_meters
                ),
            }
        )
    radius = min(1350, settings.local_road_radius_meters / 3)
    stores = []
    skus = sku_ids(sku_count)
    initial_stock = (
        4 if simulation_2 else max(8, ceil(daily_orders * 3 / (store_count * sku_count)))
    )
    for index in range(store_count):
        angle = 2 * pi * index / store_count
        location = (
            unproject(*SIMULATION_2_STORES[index])
            if simulation_2
            else unproject(radius * cos(angle), radius * sin(angle))
        )
        inventory = {sku: rng.randint(initial_stock, 2 * initial_stock) for sku in skus}
        if simulation_2:
            for sku in STORE_ASSORTMENT_EXCLUSIONS[index]:
                del inventory[sku]
            if index == 0:
                inventory[MANGO_SKU] = 0
                inventory[MILK_SKU] = 1
        stores.append(
            SimulationStore(
                store_id=entity_id(seed, f"{entity_prefix}store/{index}"),
                location=location,
                inventory=inventory,
                load_capacity=(1 if index == 0 else 4)
                if simulation_2
                else settings.default_store_load_capacity,
            )
        )
    shift_count = min(rider_count, ceil(duration / settings.rider_max_shift_seconds))
    riders = []
    for index in range(rider_count):
        location = stores[index % store_count].location
        offset = (index % shift_count) * settings.rider_max_shift_seconds
        riders.append(
            SimulationRider(
                rider_id=entity_id(seed, f"{entity_prefix}rider/{index}"),
                location=Coordinate(
                    latitude=location.latitude + rng.uniform(-0.003, 0.003),
                    longitude=location.longitude + rng.uniform(-0.003, 0.003),
                ),
                shift_starts_at_seconds=offset,
                max_order_capacity=1 if simulation_2 else settings.default_rider_max_order_capacity,
            )
        )
    profile = request.demand_profile
    if profile is None:
        profile = [
            DemandWindow(
                starts_at_seconds=start * duration // 24,
                ends_at_seconds=end * duration // 24,
                demand_multiplier=weight,
            )
            for start, end, weight in ((0, 7, 0.15), (8, 11, 2.2), (17, 22, 3.2))
        ]
    profile = sorted(profile, key=lambda window: window.starts_at_seconds)
    if any(window.ends_at_seconds > duration for window in profile) or any(
        left.ends_at_seconds > right.starts_at_seconds
        for left, right in zip(profile, profile[1:], strict=False)
    ):
        raise ValueError("Demand windows must be disjoint and lie within the scenario")
    disruptions = request.scheduled_disruptions
    if disruptions is None:
        disruptions = [
            ScheduledDisruption(
                disruption_type=kind,
                starts_at_seconds=duration * hour // 24,
                duration_seconds=min(DISRUPTION_DEFAULTS[kind][0], max(60, duration // 8)),
            )
            for kind, included, hour in (
                (DisruptionType.DEMAND_SURGE, request.include_demand_surge, 18),
                (DisruptionType.RAIN, request.include_rain_disruption, 18),
                (DisruptionType.RIDER_SHORTAGE, request.include_rider_shortage, 19),
                (DisruptionType.STORE_STOCK_OUT, request.include_store_stock_out, 20),
            )
            if included
        ]
    schedule = sorted(
        (normalize_disruption(event, event.starts_at_seconds) for event in disruptions),
        key=disruption_key,
    )
    scenario = SimulationScenario(
        scenario_id=scenario_id,
        preset=request.preset,
        config_version=CONFIG_VERSION,
        algorithm_version=f"{algorithm_version}/dispatch-{settings.optimization_config_version}",
        name=request.name,
        description="Seeded synthetic orders, riders, inventory and roads in Bengaluru.",
        random_seed=seed,
        simulation_day_seconds=duration,
        store_count=store_count,
        rider_count=rider_count,
        orders_per_day=daily_orders,
        sku_count=sku_count,
        demand_profile=profile,
        road_network_source="synthetic_bengaluru_grid",
        travel_time_profile="directed_corridor_congestion",
        disruptions=schedule,
        baseline_policy=request.baseline_policy,
        optimization_config=optimization_config,
        simulation_seconds_per_wall_second=request.simulation_seconds_per_wall_second,
        stores=stores,
        riders=riders,
    )
    for event in schedule:
        validate_disruption(event, scenario)
    if not any(weight > 0 for _, _, weight in demand_windows(scenario)):
        raise ValueError("The demand profile must allow orders within the scenario")
    return scenario


def demand_windows(scenario: SimulationScenario) -> list[tuple[int, int, float]]:
    windows = []
    previous = 0
    for window in scenario.demand_profile:
        if previous < window.starts_at_seconds:
            windows.append((previous, window.starts_at_seconds, 1.0))
        windows.append((window.starts_at_seconds, window.ends_at_seconds, window.demand_multiplier))
        previous = window.ends_at_seconds
    if previous < scenario.simulation_day_seconds:
        windows.append((previous, scenario.simulation_day_seconds, 1.0))
    return windows


@dataclass
class ScenarioInput:
    orders: list[Order]
    stores: dict[UUID, Store]
    riders: dict[UUID, Rider]
    stock: dict[UUID, dict[str, InventoryItem]]


class ScenarioGenerator:
    def __init__(
        self, scenario: SimulationScenario, started_at: datetime = SIMULATION_START
    ) -> None:
        self.scenario = scenario
        self.started_at = started_at
        self.config = scenario.optimization_config
        self.skus = sku_ids(scenario.sku_count)
        self.grid = GeoGridIndex(self.config.geo_grid_cell_size_meters)
        step = self.config.local_road_spacing_meters
        radius = min(2400, self.config.local_road_radius_meters * 0.8)
        extent = min(20, int(radius / step))
        self.locations = [
            unproject(x * step, y * step)
            for x in range(-extent, extent + 1)
            for y in range(-extent, extent + 1)
        ]
        self.locations_by_cell: dict[str, list[Coordinate]] = {}
        for location in self.locations:
            cell = self.cell_id(location)
            self.locations_by_cell.setdefault(cell, []).append(location)
        self.weights = [1 / (1 + index / 8) for index in range(len(self.skus))]

    def cell_id(self, location: Coordinate) -> str:
        return self.grid.reference(self.grid.cell_at(location)).cell_id

    def generate(self, *, concurrent_orders: int | None = None) -> ScenarioInput:
        scenario = self.scenario
        windows = demand_windows(scenario)
        rng = Random(entity_id(scenario.random_seed, "base-orders").int)
        order_count = concurrent_orders or max(
            1, round(scenario.orders_per_day * scenario.simulation_day_seconds / DAY_SECONDS)
        )
        weights = [(end - start) * weight for start, end, weight in windows]
        if concurrent_orders is None:
            times = sorted(
                rng.randrange(start, end)
                for start, end, _ in rng.choices(windows, weights=weights, k=order_count)
            )
        else:
            times = [0] * order_count
        orders = (
            self.make_simulation_2_orders(rng)
            if scenario.preset == "simulation_2"
            else self.make_orders(rng, "base", times, self.locations)
        )
        stores = {
            spec.store_id: Store(
                id=spec.store_id,
                store_code=identity[0],
                name=identity[1],
                **spec.location.model_dump(),
                status=StoreStatus.OPEN,
                current_load=0,
                load_capacity=spec.load_capacity,
                is_simulated=True,
            )
            for index, spec in enumerate(scenario.stores)
            for identity in (simulation_store_identity(index),)
        }
        riders = {}
        for index, spec in enumerate(scenario.riders):
            start = self.started_at + timedelta(seconds=spec.shift_starts_at_seconds)
            riders[spec.rider_id] = Rider(
                id=spec.rider_id,
                rider_code=f"SIM-R{index + 1:03}",
                name=RIDER_NAMES[index]
                if scenario.preset == "simulation_2"
                else f"Simulated Rider {index + 1}",
                **spec.location.model_dump(),
                status=RiderStatus.OFFLINE,
                heading_degrees=rng.randrange(360),
                current_order_count=0,
                max_order_capacity=spec.max_order_capacity,
                on_shift_since=start,
                break_due_at=start
                + timedelta(seconds=self.config.rider_max_work_before_break_seconds),
                workload_seconds_today=0,
                is_simulated=True,
            )
        stock = {
            spec.store_id: {
                sku: InventoryItem(
                    store_id=spec.store_id,
                    sku_id=sku,
                    available_quantity=quantity,
                    reserved_quantity=0,
                )
                for sku, quantity in spec.inventory.items()
            }
            for spec in scenario.stores
        }
        return ScenarioInput(orders, stores, riders, stock)

    def surge_orders(self, event: ScheduledDisruption, occurrence: int) -> list[Order]:
        assert event.duration_seconds is not None and event.multiplier is not None
        start = event.starts_at_seconds
        stop = min(start + event.duration_seconds, self.scenario.simulation_day_seconds)
        locations = (
            [point for cell in event.cell_ids for point in self.locations_by_cell.get(cell, [])]
            if event.cell_ids
            else self.locations
        )
        if not locations:
            return []
        windows = [
            (max(start, left), min(stop, right), weight)
            for left, right, weight in demand_windows(self.scenario)
            if left < stop and right > start
        ]
        weights = [(right - left) * weight for left, right, weight in windows]
        total_weight = sum(
            (right - left) * weight for left, right, weight in demand_windows(self.scenario)
        )
        base_orders = max(
            1,
            round(
                self.scenario.orders_per_day * self.scenario.simulation_day_seconds / DAY_SECONDS
            ),
        )
        count = round(
            base_orders
            * sum(weights)
            / total_weight
            * (event.multiplier - 1)
            * len(locations)
            / len(self.locations)
        )
        if not count:
            return []
        key = f"surge/{event.model_dump_json()}/{occurrence}"
        rng = Random(entity_id(self.scenario.random_seed, key).int)
        times = sorted(
            rng.randrange(left, right)
            for left, right, _ in rng.choices(windows, weights=weights, k=count)
        )
        return self.make_orders(rng, key, times, locations)

    def spread_simulation_2_locations(self, rng: Random) -> list[list[Coordinate]]:
        areas = scenario_service_areas(self.scenario)
        stores = [project(store.location) for store in self.scenario.stores]
        points_by_store = []
        spacing = 400
        for index, (area, center) in enumerate(zip(areas, stores, strict=True)):
            east, north = zip(*(project(point) for point in area.rings[0]), strict=True)
            candidates = []
            for x in range(ceil(min(east) / spacing), floor(max(east) / spacing) + 1):
                for y in range(ceil(min(north) / spacing), floor(max(north) / spacing) + 1):
                    point = x * spacing, y * spacing
                    # Preserve the preset's preferred store for the scripted stock and load cases.
                    nearest = min(stores, key=lambda store: dist(store, point))
                    if (
                        nearest == center
                        and owning_store(unproject(*point), areas) == area.store_id
                    ):
                        candidates.append(point)
            rng.shuffle(candidates)
            count = sum(owner == index for _, owner in SIMULATION_2_ARRIVALS)
            chosen = []
            for _ in range(count):
                if not candidates:
                    raise ValueError(
                        "Simulation 2 needs more distinct locations in this service area"
                    )
                anchors = [center, *chosen]
                point = max(
                    candidates, key=lambda point: min(dist(point, anchor) for anchor in anchors)
                )
                candidates.remove(point)
                chosen.append(point)
            points_by_store.append([unproject(*point) for point in chosen])
        return points_by_store

    def make_simulation_2_orders(self, rng: Random) -> list[Order]:
        orders = []
        version = self.scenario.algorithm_version.split("/", 1)[0]
        spread = version in SPREAD_ORDERS_ALGORITHM_VERSIONS
        recurring_skus = (
            [
                sku
                for sku in self.skus
                if sku != MANGO_SKU
                if all(sku in store.inventory for store in self.scenario.stores)
            ]
            if version
            in (
                DISTINCT_ASSORTMENTS_ALGORITHM_VERSION,
                EXPANDED_STOCK_ALGORITHM_VERSION,
                LIVE_STOCK_ALGORITHM_VERSION,
                STAGGERED_DEMAND_ALGORITHM_VERSION,
            )
            else self.skus[:-1]
        )
        locations = (
            [iter(points) for points in self.spread_simulation_2_locations(rng)] if spread else []
        )
        delayed_stockout = version in (
            LIVE_STOCK_ALGORITHM_VERSION,
            STAGGERED_DEMAND_ALGORITHM_VERSION,
        )
        milk_orders = (1, 8) if delayed_stockout else (1, 2)
        catalog_offset = (
            24 if version == STAGGERED_DEMAND_ALGORITHM_VERSION else 20 if delayed_stockout else 8
        )
        for index, (offset, store_index) in enumerate(SIMULATION_2_ARRIVALS):
            if version == STAGGERED_DEMAND_ALGORITHM_VERSION:
                offset = SIMULATION_2_STAGGERED_OFFSETS[index]
            if spread:
                location = next(locations[store_index])
            else:
                x, y = project(self.scenario.stores[store_index].location)
                location = unproject(x + rng.randrange(-180, 181), y + rng.randrange(-180, 181))
            order = self.make_orders(rng, f"simulation-2/{index}", [offset], [location])[0]
            if delayed_stockout or version == EXPANDED_STOCK_ALGORITHM_VERSION:
                if index == 0:
                    sku = MANGO_SKU
                elif index in milk_orders:
                    # The second milk order tests a stockout created by the first sale.
                    sku = MILK_SKU
                else:
                    sku = recurring_skus[(index + catalog_offset) % len(recurring_skus)]
            else:
                sku = self.skus[-1] if index == 0 else recurring_skus[index % len(recurring_skus)]
            order.items = [OrderItem(sku_id=sku, quantity=1)]
            order.priority = OrderPriority.URGENT
            orders.append(order)
        return orders

    def make_orders(
        self, rng: Random, key: str, times: list[int], locations: list[Coordinate]
    ) -> list[Order]:
        orders = []
        for index, offset in enumerate(times):
            location = rng.choice(locations)
            placed = self.started_at + timedelta(seconds=offset)
            count = rng.randint(1, min(3, len(self.skus)))
            basket: dict[str, int] = {}
            for sku in rng.choices(self.skus, weights=self.weights, k=count):
                basket[sku] = basket.get(sku, 0) + rng.randint(1, 2)
            order_id = entity_id(self.scenario.random_seed, f"{key}/{index}")
            orders.append(
                Order(
                    id=order_id,
                    order_code=f"SIM-{order_id.hex[:12]}",
                    status=OrderStatus.PLACED,
                    priority=rng.choices(list(OrderPriority), weights=(5, 85, 8, 2))[0],
                    **location.model_dump(),
                    delivery_address_label=self.cell_id(location),
                    placed_at=placed,
                    sla_deadline_at=placed + timedelta(seconds=self.config.order_sla_seconds),
                    is_simulated=True,
                    items=[
                        OrderItem(sku_id=sku, quantity=quantity)
                        for sku, quantity in sorted(basket.items())
                    ],
                )
            )
        return orders
