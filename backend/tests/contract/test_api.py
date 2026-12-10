import json
from pathlib import Path
from uuid import UUID

import pytest
from fastapi.testclient import TestClient

from app.core.config import Settings
from app.integrations import health as dependencies
from app.main import create_app
from app.schemas.common import ErrorResponse

PREFIX = "/api/v1"
ID = "d9542771-df09-49b5-b5e2-0f1c2b7dd281"
EXPORTED_SPEC = Path(__file__).resolve().parents[3] / "docs" / "openapi.json"
ORDER = {
    "customer_location": {"latitude": 12.9716, "longitude": 77.5946},
    "delivery_address_label": "Area A",
    "items": [{"sku_id": "SKU-MILK-1L", "quantity": 1}],
    "priority": "normal",
    "is_simulated": True,
}


@pytest.fixture
def client() -> TestClient:
    return TestClient(create_app(Settings.model_construct()))


def test_contract_export_matches_runtime(client: TestClient) -> None:
    response = client.get("/openapi.json")
    assert response.status_code == 200
    assert response.json() == json.loads(EXPORTED_SPEC.read_text(encoding="utf-8"))
    assert len(response.json()["paths"]) == 17
    assert sum(len(operations) for operations in response.json()["paths"].values()) == 19
    assert client.get("/docs").status_code == 200


@pytest.mark.parametrize(
    ("method", "path", "body"),
    [
        ("GET", "/dashboard/summary", None),
        ("GET", "/orders?page=2&page_size=10&status=placed", None),
        ("POST", "/orders", ORDER),
        ("GET", f"/orders/{ID}", None),
        ("GET", f"/orders/{ID}/eta", None),
        ("GET", "/stores?status=open", None),
        ("GET", f"/stores/{ID}", None),
        ("GET", "/riders?status=available", None),
        ("GET", f"/riders/{ID}", None),
        ("GET", "/map/operations?south=5&west=176&north=10&east=-176&zoom=12", None),
        ("POST", "/dispatch/optimize", {"mode": "optimized"}),
        ("GET", f"/dispatch/plans/{ID}", None),
        ("POST", "/simulations?mode=baseline", {"name": "Demo"}),
        ("GET", "/simulations?status=queued", None),
        ("GET", f"/simulations/{ID}", None),
        ("POST", f"/simulations/{ID}/disruptions", {"disruption_type": "rain"}),
        ("GET", f"/simulations/{ID}/metrics", None),
        ("GET", f"/analytics/comparison?baseline_run_id={ID}&optimized_run_id={ID}", None),
    ],
)
def test_typed_stubs(client: TestClient, method: str, path: str, body: object) -> None:
    response = client.request(method, PREFIX + path, json=body)
    assert response.status_code == 501
    error = ErrorResponse.model_validate(response.json()).error
    assert error.code == "NOT_IMPLEMENTED"
    assert isinstance(error.request_id, UUID)


@pytest.mark.parametrize(
    "path",
    [
        "/orders?page=0",
        "/orders?page_size=101",
        "/orders?status=ready",
        "/orders/not-a-uuid",
        "/map/operations?south=2",
        "/map/operations?south=8&west=2&north=6&east=9",
        "/analytics/comparison",
    ],
)
def test_invalid_query_or_path_uses_error_envelope(client: TestClient, path: str) -> None:
    response = client.get(PREFIX + path)
    assert response.status_code == 422
    error = ErrorResponse.model_validate(response.json()).error
    assert error.code == "VALIDATION_ERROR"
    assert error.details


def test_invalid_order_redacts_inputs(client: TestClient) -> None:
    body = {**ORDER, "items": [{"sku_id": "SKU-MILK-1L", "quantity": "private-value"}]}
    response = client.post(PREFIX + "/orders", json=body)
    assert response.status_code == 422
    error = ErrorResponse.model_validate(response.json()).error
    assert error.details[0].location == ["body", "items", 0, "quantity"]
    assert "private-value" not in response.text


def test_not_found_has_standard_error(client: TestClient) -> None:
    response = client.get(PREFIX + "/unknown")
    assert response.status_code == 404
    assert ErrorResponse.model_validate(response.json()).error.code == "NOT_FOUND"


@pytest.mark.parametrize(
    ("postgres", "redis", "osrm_enabled", "osrm", "status", "ready"),
    [
        (True, True, False, False, "ok", True),
        (True, False, False, False, "degraded", True),
        (False, True, False, False, "degraded", False),
        (True, True, True, False, "degraded", True),
        (True, True, True, True, "ok", True),
    ],
)
def test_health_reports_probe_results(
    monkeypatch: pytest.MonkeyPatch,
    postgres: bool,
    redis: bool,
    osrm_enabled: bool,
    osrm: bool,
    status: str,
    ready: bool,
) -> None:
    osrm_called = False

    async def check_postgres(_: Settings) -> bool:
        return postgres

    async def check_redis(_: Settings) -> bool:
        return redis

    async def check_osrm(_: Settings) -> bool:
        nonlocal osrm_called
        osrm_called = True
        return osrm

    monkeypatch.setattr(dependencies, "check_postgres", check_postgres)
    monkeypatch.setattr(dependencies, "check_redis", check_redis)
    monkeypatch.setattr(dependencies, "check_osrm", check_osrm)

    settings = Settings.model_construct(osrm_enabled=osrm_enabled)
    response = TestClient(create_app(settings)).get(PREFIX + "/health")
    assert response.status_code == 200
    assert response.json() == {
        "status": status,
        "ready": ready,
        "dependencies": {
            "postgres": "available" if postgres else "unavailable",
            "redis": "available" if redis else "unavailable",
            "osrm": ("available" if osrm else "unavailable") if osrm_enabled else "disabled",
        },
    }
    assert osrm_called == osrm_enabled


def test_cors_preflight(client: TestClient) -> None:
    origin = "http://localhost:5173"
    response = client.options(
        PREFIX + "/orders",
        headers={"Origin": origin, "Access-Control-Request-Method": "POST"},
    )
    assert response.status_code == 200
    assert response.headers["access-control-allow-origin"] == origin


def test_socket_closes_without_sending_synthetic_events(client: TestClient) -> None:
    with client.websocket_connect(PREFIX + "/ws/operations") as websocket:
        message = websocket.receive()
    assert message["type"] == "websocket.close"
    assert message["code"] == 1013
