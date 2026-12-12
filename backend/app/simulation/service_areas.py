import json
from functools import lru_cache
from pathlib import Path
from uuid import UUID

from app.schemas.common import Coordinate
from app.schemas.operations import SimulationServiceArea
from app.schemas.simulation import SimulationScenario

SERVICE_AREA_ALGORITHM_VERSION = "phase4-2"
SPREAD_ORDERS_ALGORITHM_VERSION = "phase4-3"
DISTINCT_ASSORTMENTS_ALGORITHM_VERSION = "phase4-4"
EXPANDED_STOCK_ALGORITHM_VERSION = "phase4-5"
LIVE_STOCK_ALGORITHM_VERSION = "phase4-6"
STAGGERED_DEMAND_ALGORITHM_VERSION = "phase4-7"
SPREAD_ORDERS_ALGORITHM_VERSIONS = (
    SPREAD_ORDERS_ALGORITHM_VERSION,
    DISTINCT_ASSORTMENTS_ALGORITHM_VERSION,
    EXPANDED_STOCK_ALGORITHM_VERSION,
    LIVE_STOCK_ALGORITHM_VERSION,
    STAGGERED_DEMAND_ALGORITHM_VERSION,
)


@lru_cache(maxsize=2)
def bengaluru_rings(simulation_2: bool = False) -> list[list[list[Coordinate]]]:
    filename = (
        "bengaluru_simulation_2_areas.json" if simulation_2 else "bengaluru_service_areas.json"
    )
    data = json.loads(Path(__file__).with_name(filename).read_text(encoding="utf8"))
    return [
        [[Coordinate(longitude=lon, latitude=lat) for lon, lat in ring] for ring in polygon]
        for polygon in data["boundaries"]
    ]


def scenario_service_areas(scenario: SimulationScenario) -> list[SimulationServiceArea]:
    version = scenario.algorithm_version.split("/", 1)[0]
    if len(scenario.stores) != 3 or version not in (
        SERVICE_AREA_ALGORITHM_VERSION,
        *SPREAD_ORDERS_ALGORITHM_VERSIONS,
    ):
        return []
    return [
        SimulationServiceArea(store_id=store.store_id, rings=rings)
        for store, rings in zip(
            scenario.stores, bengaluru_rings(scenario.preset == "simulation_2"), strict=True
        )
    ]


def ring_contains(point: Coordinate, ring: list[Coordinate]) -> bool:
    inside = False
    x, y = point.longitude, point.latitude
    for start, end in zip(ring[:-1], ring[1:], strict=True):
        x1, y1 = start.longitude, start.latitude
        x2, y2 = end.longitude, end.latitude
        if (y1 > y) != (y2 > y) and x < x1 + (x2 - x1) * (y - y1) / (y2 - y1):
            inside = not inside
    return inside


def owning_store(point: Coordinate, areas: list[SimulationServiceArea]) -> UUID | None:
    for area in areas:
        exterior, *holes = area.rings
        if ring_contains(point, exterior) and not any(ring_contains(point, hole) for hole in holes):
            return area.store_id
    return None
