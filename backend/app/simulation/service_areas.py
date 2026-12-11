import json
from functools import lru_cache
from pathlib import Path
from uuid import UUID

from app.schemas.common import Coordinate
from app.schemas.operations import SimulationServiceArea
from app.schemas.simulation import SimulationScenario

SERVICE_AREA_ALGORITHM_VERSION = "phase4-2"


@lru_cache(maxsize=1)
def bengaluru_rings() -> list[list[list[Coordinate]]]:
    data = json.loads(Path(__file__).with_name("bengaluru_service_areas.json").read_text())
    return [
        [
            [Coordinate(longitude=lon, latitude=lat) for lon, lat in ring]
            for ring in polygon
        ]
        for polygon in data["boundaries"]
    ]


def scenario_service_areas(scenario: SimulationScenario) -> list[SimulationServiceArea]:
    if (
        len(scenario.stores) != 3
        or scenario.algorithm_version.split("/", 1)[0] != SERVICE_AREA_ALGORITHM_VERSION
    ):
        return []
    return [
        SimulationServiceArea(store_id=store.store_id, rings=rings)
        for store, rings in zip(scenario.stores, bengaluru_rings(), strict=True)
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
