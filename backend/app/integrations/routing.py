from dataclasses import dataclass
from functools import lru_cache
from math import hypot, isfinite
from typing import Protocol

import httpx
import networkx as nx

from app.core.config import Settings
from app.domain.enums import RoutingMode
from app.optimization.geo_utils import distance_meters, project, unproject
from app.schemas.common import Coordinate

MAX_GRAPH_SPEED_METERS_PER_SECOND = 9.0
LOCAL_ACCESS_SPEED_METERS_PER_SECOND = 4.0


@dataclass(frozen=True)
class RouteLeg:
    distance_meters: float
    duration_seconds: float
    routing_mode: RoutingMode
    geometry: tuple[Coordinate, ...] | None = None


class RouteUnavailable(Exception):
    pass


class RoutingProvider(Protocol):
    def route(self, start: Coordinate, end: Coordinate) -> RouteLeg: ...


def tomtom_road_geometry(
    client: httpx.Client,
    api_key: str,
    start: Coordinate,
    end: Coordinate,
) -> list[Coordinate]:
    if start == end:
        return []
    locations = f"{start.latitude},{start.longitude}:{end.latitude},{end.longitude}"
    try:
        response = client.get(
            f"https://api.tomtom.com/routing/1/calculateRoute/{locations}/json",
            params={
                "key": api_key,
                "travelMode": "motorcycle",
                "traffic": "false",
                "routeRepresentation": "polyline",
            },
        )
        response.raise_for_status()
        points = response.json()["routes"][0]["legs"][0]["points"]
        geometry = [Coordinate.model_validate(point) for point in points]
    except (httpx.HTTPError, ValueError, KeyError, TypeError, IndexError):
        return []
    return geometry if len(geometry) >= 2 else []


class OsrmRoutingProvider:
    def __init__(
        self, client: httpx.Client, base_url: str, timeout_seconds: float, rain_multiplier: float
    ) -> None:
        self.client = client
        self.base_url = base_url.rstrip("/")
        self.timeout_seconds = timeout_seconds
        self.rain_multiplier = rain_multiplier
        self.offline = False

    def route(self, start: Coordinate, end: Coordinate) -> RouteLeg:
        if self.offline:
            raise RouteUnavailable("OSRM is unavailable for this planning cycle")
        coordinates = f"{start.longitude},{start.latitude};{end.longitude},{end.latitude}"
        try:
            response = self.client.get(
                f"{self.base_url}/route/v1/driving/{coordinates}",
                params={"overview": "full", "alternatives": "false", "geometries": "geojson"},
                timeout=self.timeout_seconds,
            )
            if response.status_code == 400 and response.json().get("code") in {
                "NoRoute",
                "NoSegment",
            }:
                raise RouteUnavailable("OSRM has no route for this pair")
            response.raise_for_status()
            payload = response.json()
            if payload["code"] != "Ok":
                raise RouteUnavailable("OSRM has no route for this pair")
            route = payload["routes"][0]
            distance, duration = float(route["distance"]), float(route["duration"])
            if not all(isfinite(value) and value >= 0 for value in (distance, duration)):
                raise ValueError("Invalid OSRM route metrics")
        except (
            httpx.HTTPError,
            ValueError,
            KeyError,
            TypeError,
            IndexError,
            AttributeError,
        ) as exc:
            self.offline = True
            raise RouteUnavailable("OSRM request failed") from exc
        geometry = None
        raw_geometry = route.get("geometry")
        if isinstance(raw_geometry, dict) and raw_geometry.get("type") == "LineString":
            coordinates = raw_geometry.get("coordinates")
            if isinstance(coordinates, list):
                geometry = tuple(
                    Coordinate(latitude=float(point[1]), longitude=float(point[0]))
                    for point in coordinates
                    if isinstance(point, list) and len(point) >= 2
                )
        return RouteLeg(
            distance,
            duration * self.rain_multiplier,
            RoutingMode.OSRM,
            geometry or None,
        )


@lru_cache(maxsize=4)
def synthetic_road_graph(spacing_meters: int, radius_meters: int) -> nx.DiGraph:
    graph = nx.DiGraph()
    extent = radius_meters // spacing_meters
    for x in range(-extent, extent + 1):
        for y in range(-extent, extent + 1):
            graph.add_node((x, y))
    for x, y in graph:
        for dx, dy in ((0, 1), (1, 0), (1, 1)):
            neighbor = x + dx, y + dy
            if neighbor not in graph or (dx == dy and (x + 2 * y) % 4):
                continue
            distance = spacing_meters * hypot(dx, dy)
            # Traffic varies by corridor and direction, with no random input.
            traffic = (11 * x + 7 * y + 3 * dx + dy) % 7
            for source, target, congestion in (
                ((x, y), neighbor, traffic),
                (neighbor, (x, y), (traffic + 2) % 7),
            ):
                speed = MAX_GRAPH_SPEED_METERS_PER_SECOND - congestion * 0.65
                graph.add_edge(
                    source, target, distance_meters=distance, duration_seconds=distance / speed
                )
    return graph


class LocalGraphRoutingProvider:
    def __init__(self, spacing_meters: int, radius_meters: int, rain_multiplier: float) -> None:
        self.spacing_meters = spacing_meters
        self.rain_multiplier = rain_multiplier
        self.graph = synthetic_road_graph(spacing_meters, radius_meters)

    def _snap(self, location: Coordinate) -> tuple[tuple[int, int], float]:
        x, y = project(location)
        node = round(x / self.spacing_meters), round(y / self.spacing_meters)
        access_distance = hypot(
            x - node[0] * self.spacing_meters, y - node[1] * self.spacing_meters
        )
        return node, access_distance

    def _heuristic(self, node: tuple[int, int], target: tuple[int, int]) -> float:
        return (
            hypot(node[0] - target[0], node[1] - target[1])
            * self.spacing_meters
            / MAX_GRAPH_SPEED_METERS_PER_SECOND
        )

    def route(self, start: Coordinate, end: Coordinate) -> RouteLeg:
        if start == end:
            return RouteLeg(0, 0, RoutingMode.LOCAL_GRAPH)
        source, start_access = self._snap(start)
        target, end_access = self._snap(end)
        try:
            path = nx.astar_path(
                self.graph, source, target, heuristic=self._heuristic, weight="duration_seconds"
            )
        except (nx.NodeNotFound, nx.NetworkXNoPath) as exc:
            raise RouteUnavailable("Outside the connected Bengaluru road graph") from exc
        distance = start_access + end_access
        duration = distance / LOCAL_ACCESS_SPEED_METERS_PER_SECOND
        for first, second in zip(path, path[1:], strict=False):
            edge = self.graph[first][second]
            distance += edge["distance_meters"]
            duration += edge["duration_seconds"]
        geometry = [start]
        for node in path:
            geometry.append(
                unproject(
                    node[0] * self.spacing_meters,
                    node[1] * self.spacing_meters,
                )
            )
        geometry.append(end)
        return RouteLeg(
            distance,
            duration * self.rain_multiplier,
            RoutingMode.LOCAL_GRAPH,
            tuple(geometry),
        )


class SimulatedRoutingProvider:
    def __init__(
        self, detour_ratio: float, speed_meters_per_second: float, rain_multiplier: float
    ) -> None:
        self.detour_ratio = detour_ratio
        self.speed_meters_per_second = speed_meters_per_second
        self.rain_multiplier = rain_multiplier

    def route(self, start: Coordinate, end: Coordinate) -> RouteLeg:
        distance = distance_meters(start, end) * self.detour_ratio
        return RouteLeg(
            distance,
            distance / self.speed_meters_per_second * self.rain_multiplier,
            RoutingMode.SIMULATED_ESTIMATE,
        )


class FallbackRoutingProvider:
    def __init__(self, providers: tuple[RoutingProvider, ...]) -> None:
        self.providers = providers
        self.cache: dict[tuple[float, float, float, float], RouteLeg] = {}

    def route(self, start: Coordinate, end: Coordinate) -> RouteLeg:
        key = start.latitude, start.longitude, end.latitude, end.longitude
        if key not in self.cache:
            for provider in self.providers:
                try:
                    self.cache[key] = provider.route(start, end)
                    break
                except RouteUnavailable:
                    continue
            else:
                raise RouteUnavailable("No routing provider can serve this pair")
        return self.cache[key]


def routing_provider(
    settings: Settings, client: httpx.Client, rain_multiplier: float | None = None
) -> RoutingProvider:
    rain = settings.routing_rain_multiplier if rain_multiplier is None else rain_multiplier
    providers: list[RoutingProvider] = []
    if settings.osrm_enabled:
        providers.append(
            OsrmRoutingProvider(
                client, str(settings.osrm_base_url), settings.routing_timeout_seconds, rain
            )
        )
    providers.extend(
        (
            LocalGraphRoutingProvider(
                settings.local_road_spacing_meters, settings.local_road_radius_meters, rain
            ),
            SimulatedRoutingProvider(
                settings.simulated_road_detour_ratio,
                settings.simulated_speed_meters_per_second,
                rain,
            ),
        )
    )
    return FallbackRoutingProvider(tuple(providers))
