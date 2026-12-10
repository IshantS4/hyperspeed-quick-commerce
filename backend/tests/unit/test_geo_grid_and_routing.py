from uuid import UUID

import httpx
import pytest
from redis import Redis, RedisError

from app.core.config import Settings
from app.domain.enums import RoutingMode
from app.integrations.routing import (
    LocalGraphRoutingProvider,
    routing_provider,
)
from app.optimization.geo_grid import GeoGridIndex, RedisGeoGridAdapter
from app.optimization.geo_utils import distance_meters, project, unproject


@pytest.mark.parametrize(
    ("east", "north", "cell"),
    [
        (0, 0, (0, 0)),
        (499.999, 499.999, (0, 0)),
        (500, 500, (1, 1)),
        (-0.001, -500, (-1, -1)),
        (-500.001, 0, (-2, 0)),
    ],
)
def test_projected_grid_boundaries(east, north, cell) -> None:
    point = unproject(east, north)
    assert project(point) == pytest.approx((east, north), abs=1e-8)
    grid = GeoGridIndex()
    assert grid.cell_at(point) == cell
    assert grid.cell(point).cell_id == f"grid-500m-{cell[0]}-{cell[1]}"
    assert GeoGridIndex(250).cell_at(unproject(250, 250)) == (1, 1)


def test_search_expands_past_ineligible_neighbors_and_tracks_moves() -> None:
    grid = GeoGridIndex()
    origin = unproject(20, 5)
    nearby, neighbor, far = (UUID(int=index) for index in range(1, 4))
    grid.add("rider", nearby, origin)
    grid.add("rider", neighbor, unproject(550, 0))
    grid.add("rider", far, unproject(-1200, 0))
    found = grid.search("rider", origin, max_rings=4, limit=2, eligible=lambda id: id != nearby)
    assert found.entity_ids == (neighbor, far)
    assert found.rings_searched == 3
    assert found.search_radius_meters == 2000
    grid.update("rider", far, origin)
    grid.remove("rider", nearby)
    assert grid.cell(origin).rider_ids == [far]
    assert grid.cell(unproject(-1200, 0)).rider_ids == []
    assert grid.search(
        "rider", origin, max_rings=0, limit=1, eligible=lambda _: True
    ).entity_ids == (far,)


def test_redis_read_failure_preserves_moved_membership(monkeypatch) -> None:
    def offline(*_args):
        raise RedisError("Redis offline")

    adapter = RedisGeoGridAdapter(Redis())
    monkeypatch.setattr(adapter, "write", lambda *_: None)
    monkeypatch.setattr(adapter, "members", offline)
    grid = GeoGridIndex(redis_adapter=adapter)
    rider = UUID(int=1)
    origin, moved = unproject(0, 0), unproject(600, 1)
    grid.add("rider", rider, origin)
    grid.update("rider", rider, moved)
    assert grid.cell(origin).rider_ids == []
    assert grid.degraded
    assert grid.cell(moved).rider_ids == [rider]
    grid.remove("rider", rider)
    assert grid.cell(moved).rider_ids == []


def test_redis_write_failure_uses_memory(monkeypatch) -> None:
    adapter = RedisGeoGridAdapter(Redis())

    def offline(*_args):
        raise RedisError("Redis offline")

    monkeypatch.setattr(adapter, "write", offline)
    grid = GeoGridIndex(redis_adapter=adapter)
    point, store = unproject(0, 0), UUID(int=1)
    grid.add("store", store, point)
    assert grid.degraded
    assert grid.cell(point).store_ids == [store]


def test_routing_fallback_chain_and_distance_semantics() -> None:
    start, end = unproject(0, 0), unproject(800, 400)
    distant = unproject(30000, 0)
    calls = []

    def osrm(request: httpx.Request) -> httpx.Response:
        calls.append(request)
        assert request.url.path.startswith("/route/v1/driving/77.5946,12.9716;")
        return httpx.Response(
            200, json={"code": "Ok", "routes": [{"distance": 1234, "duration": 250}]}
        )

    settings = Settings.model_construct(osrm_enabled=True)
    with httpx.Client(transport=httpx.MockTransport(osrm)) as client:
        provider = routing_provider(settings, client)
        first = provider.route(start, end)
        assert first.routing_mode == RoutingMode.OSRM
        assert first.distance_meters == 1234
        assert provider.route(start, end) == first
    assert len(calls) == 1

    def unavailable(request: httpx.Request) -> httpx.Response:
        calls.append(request)
        raise httpx.ConnectError("OSRM offline")

    with httpx.Client(transport=httpx.MockTransport(unavailable)) as client:
        provider = routing_provider(settings, client)
        assert provider.route(start, end).routing_mode == RoutingMode.LOCAL_GRAPH
        fallback = provider.route(start, distant)
        assert fallback.routing_mode == RoutingMode.SIMULATED_ESTIMATE
        assert fallback.distance_meters == pytest.approx(distance_meters(start, distant) * 1.35)
    assert len(calls) == 2


def test_local_graph_is_deterministic_directed_and_rain_slows_travel() -> None:
    dry = LocalGraphRoutingProvider(400, 2000, 1.0)
    rainy = LocalGraphRoutingProvider(400, 2000, 1.5)
    start, end = unproject(0, 0), unproject(400, 0)
    forward = dry.route(start, end)
    assert forward == dry.route(start, end)
    assert dry.route(end, start).duration_seconds != forward.duration_seconds
    assert rainy.route(start, end).distance_meters == pytest.approx(forward.distance_meters)
    assert rainy.route(start, end).duration_seconds == pytest.approx(forward.duration_seconds * 1.5)
