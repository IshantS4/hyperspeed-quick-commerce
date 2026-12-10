from datetime import datetime, timedelta
from uuid import UUID, uuid4

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import Engine, func, select
from sqlalchemy.orm import Session

from app.core.config import Settings
from app.domain.enums import OrderStatus, RiderStatus, RoutingMode, SolverStatus, StopType
from app.models import (
    DispatchAssignment,
    DispatchPlan,
    EtaPrediction,
    InventoryItem,
    Order,
    Rider,
    RiderLocation,
    RoutePlan,
    RouteStop,
    Store,
)
from app.models.base import utc_now
from app.services.demo_seed import DEMO_ACTIVE_ORDER_COUNT, demo_id, seed_demo
from app.services.orders import transition_order

PREFIX = "/api/v1"
PAYLOAD = {
    "customer_location": {"latitude": 12.9784, "longitude": 77.6408},
    "delivery_address_label": "Integration Zone",
    "items": [{"sku_id": "SKU-MILK-1L", "quantity": 2}],
    "priority": "high",
    "is_simulated": True,
}


@pytest.fixture
def seeded(db_engine: Engine) -> None:
    with Session(db_engine) as session, session.begin():
        seed_demo(session, Settings.model_construct())


def test_order_create_detail_and_filters(client: TestClient, db_engine: Engine) -> None:
    first = client.post(
        f"{PREFIX}/orders",
        json=PAYLOAD | {"items": [*PAYLOAD["items"], {"sku_id": "SKU-MILK-1L", "quantity": 1}]},
    )
    assert first.status_code == 201
    creation = first.json()
    order = creation["order"]
    order_id = order["id"]
    assert creation["eta"] is None and creation["eta_status"] == "pending"
    assert order["status"] == "placed"
    assert order["predicted_eta_at"] is None
    assert order["items"] == [{"sku_id": "SKU-MILK-1L", "quantity": 3}]
    assert client.get(f"{PREFIX}/orders/{order_id}").json() == order

    second = client.post(f"{PREFIX}/orders", json=PAYLOAD | {"is_simulated": False})
    assert second.status_code == 201
    page = client.get(
        f"{PREFIX}/orders",
        params={
            "page_size": 1,
            "zone": "integration zone",
            "status": "placed",
            "is_simulated": True,
        },
    ).json()
    assert page == {"total": 1, "page": 1, "page_size": 1, "items": [order]}
    assert client.get(f"{PREFIX}/orders", params={"page": 3, "page_size": 1}).json()["items"] == []
    assert client.get(f"{PREFIX}/orders/{order_id}/eta").json()["eta_status"] == "pending"

    now = utc_now()
    with Session(db_engine) as session, session.begin():
        record = session.get(Order, UUID(order_id))
        assert record is not None
        for seconds, calculated_at in ((200, now - timedelta(seconds=10)), (300, now)):
            session.add(
                EtaPrediction(
                    order_id=record.id,
                    predicted_eta_at=now + timedelta(seconds=seconds),
                    eta_seconds=seconds,
                    confidence=None,
                    model_version="integration-test",
                    calculated_at=calculated_at,
                    is_simulated=True,
                )
            )
    response = client.get(f"{PREFIX}/orders/{order_id}/eta").json()
    assert response["eta_status"] == "available"
    assert response["eta"]["eta_seconds"] == 300
    assert client.get(f"{PREFIX}/orders/{order_id}").json()["eta_seconds"] == 300
    assert client.get(f"{PREFIX}/orders?status=placed&sla_state=within_sla").json()["total"] == 2


def test_sla_states_and_dashboard_take_effect_from_persisted_data(
    client: TestClient, db_engine: Engine
) -> None:
    order_ids = [
        client.post(f"{PREFIX}/orders", json=PAYLOAD).json()["order"]["id"] for _ in range(3)
    ]
    now = utc_now()
    with Session(db_engine) as session, session.begin():
        overdue = session.get(Order, UUID(order_ids[0]))
        assert overdue is not None
        overdue.placed_at = now - timedelta(minutes=30)
        overdue.sla_deadline_at = now - timedelta(minutes=10)
        session.add(
            EtaPrediction(
                order_id=UUID(order_ids[1]),
                predicted_eta_at=now + timedelta(minutes=30),
                eta_seconds=1800,
                model_version="integration-test",
                calculated_at=now,
                is_simulated=True,
            )
        )

    for state, order_id in zip(("breached", "at_risk", "within_sla"), order_ids, strict=True):
        response = client.get(f"{PREFIX}/orders", params={"sla_state": state})
        assert response.status_code == 200
        assert [item["id"] for item in response.json()["items"]] == [order_id]

    summary = client.get(f"{PREFIX}/dashboard/summary").json()
    assert summary["delayed_order_count"] == 1
    assert summary["sla_at_risk_order_count"] == 1
    assert summary["sla_within_order_count"] == 1
    assert summary["pending_order_count"] == 3
    assert summary["average_eta_seconds"] == pytest.approx(1800, abs=15)


def test_dashboard_trend_counts_on_time_deliveries_in_the_placement_bucket(
    client: TestClient, db_engine: Engine
) -> None:
    assert client.get(f"{PREFIX}/dashboard/trend", params={"window": "invalid"}).status_code == 422
    now = utc_now()
    placement = now.replace(minute=0, second=0, microsecond=0) - timedelta(hours=2)
    for minutes_to_delivery in (10, 30):
        created = client.post(f"{PREFIX}/orders", json=PAYLOAD).json()["order"]
        with Session(db_engine) as session, session.begin():
            order = session.get(Order, UUID(created["id"]))
            assert order is not None
            order.placed_at = placement
            order.sla_deadline_at = placement + timedelta(minutes=20)
            order.delivered_at = placement + timedelta(minutes=minutes_to_delivery)
            order.status = OrderStatus.DELIVERED

    response = client.get(f"{PREFIX}/dashboard/trend", params={"window": "6h"})
    assert response.status_code == 200
    trend = response.json()
    assert trend["data_mode"] == "simulation"
    assert len(trend["points"]) == 6
    order_buckets = [point for point in trend["points"] if point["order_count"]]
    assert len(order_buckets) == 1
    assert datetime.fromisoformat(order_buckets[0]["bucket_at"]) == placement
    assert order_buckets[0]["order_count"] == 2
    assert order_buckets[0]["within_sla_order_count"] == 1


def test_fleet_dashboard_and_seed_idempotence(
    client: TestClient, db_engine: Engine, seeded: None
) -> None:
    with Session(db_engine) as session, session.begin():
        stock = session.get(InventoryItem, demo_id("store:0:SKU-MILK-1L"))
        assert stock is not None
        stock.reserved_quantity = 1
    with Session(db_engine) as session, session.begin():
        counts = seed_demo(session, Settings.model_construct())
        assert counts == {
            "random_seed": 42,
            "stores": 3,
            "skus": 40,
            "riders": 30,
            "demo_order_records": DEMO_ACTIVE_ORDER_COUNT,
        }
        assert session.scalar(select(func.count()).select_from(InventoryItem)) == 120
        assert session.scalar(select(func.count()).select_from(RiderLocation)) == 30
        assert session.get(InventoryItem, demo_id("store:0:SKU-MILK-1L")).reserved_quantity == 1

    stores = client.get(f"{PREFIX}/stores?status=open&page_size=1").json()
    assert stores["total"] == 3 and len(stores["items"]) == 1
    store_id = stores["items"][0]["id"]
    detail = client.get(f"{PREFIX}/stores/{store_id}").json()
    assert len(detail["inventory"]) == 40
    riders = client.get(f"{PREFIX}/riders?status=available").json()
    assert riders["total"] == 24
    rider_id = riders["items"][0]["id"]
    assert client.get(f"{PREFIX}/riders/{rider_id}").json()["assignments"] == []

    summary = client.get(f"{PREFIX}/dashboard/summary").json()
    assert summary["open_store_count"] == 3
    assert summary["active_order_count"] == DEMO_ACTIVE_ORDER_COUNT
    assert summary["offline_rider_count"] == 3
    assert summary["average_eta_seconds"] is None
    assert summary["orders_per_hour"] == DEMO_ACTIVE_ORDER_COUNT
    assert summary["data_mode"] == "simulation"

    bounds = "south=12.96&west=77.62&north=13&east=77.66"
    snapshot = client.get(f"{PREFIX}/map/operations?{bounds}").json()
    assert [store["id"] for store in snapshot["stores"]] == [store_id]
    assert 0 < len(snapshot["riders"]) < 30
    assert 0 < len(snapshot["orders"]) < DEMO_ACTIVE_ORDER_COUNT
    grid = snapshot["geo_grid_cells"]
    for collection, id_key, location_key in (
        ("stores", "store_ids", "location"),
        ("riders", "rider_ids", "current_location"),
        ("orders", "order_ids", "customer_location"),
    ):
        cells_by_id = {entity_id: cell for cell in grid for entity_id in cell[id_key]}
        assert cells_by_id.keys() == {entity["id"] for entity in snapshot[collection]}
        for entity in snapshot[collection]:
            cell = cells_by_id[entity["id"]]
            assert cell["cell_size_meters"] == 500
            for axis in ("latitude", "longitude"):
                assert cell["southwest"][axis] <= entity[location_key][axis]
                assert entity[location_key][axis] <= cell["northeast"][axis]


def test_persisted_route_and_rider_assignment_visibility(
    client: TestClient, db_engine: Engine, seeded: None
) -> None:
    with Session(db_engine) as session, session.begin():
        now = utc_now()
        order = session.get(Order, demo_id("order:0"))
        rider_id = demo_id("rider:2")
        store = session.get(Store, demo_id("store:0"))
        assert order is not None and store is not None
        route = RoutePlan(
            store_id=store.id,
            rider_id=rider_id,
            routing_mode=RoutingMode.SIMULATED_ESTIMATE,
            total_distance_meters=100,
            total_duration_seconds=120,
            solver_status=SolverStatus.FEASIBLE,
            stops=[
                RouteStop(
                    sequence=1,
                    stop_type=StopType.PICKUP,
                    order_id=order.id,
                    latitude=store.latitude,
                    longitude=store.longitude,
                    estimated_arrival_at=now,
                )
            ],
        )
        plan = DispatchPlan(planning_window_seconds=30, is_simulated=True)
        session.add_all([route, plan])
        session.flush()
        order.route_plan_id = route.id
        order.assigned_rider_id = rider_id
        session.add(
            DispatchAssignment(
                dispatch_plan_id=plan.id,
                rider_id=rider_id,
                store_id=store.id,
                route_plan_id=route.id,
                order_ids=[order.id],
                predicted_eta_at=now,
                estimated_delivery_time_seconds=120,
                estimated_distance_meters=100,
            )
        )
        route_id = str(route.id)

    detail = client.get(f"{PREFIX}/riders/{rider_id}").json()
    assert detail["assignments"][0]["route_plan_id"] == route_id
    snapshot = client.get(
        f"{PREFIX}/map/operations?south=12.96&west=77.63&north=13&east=77.65"
    ).json()
    assert [route["id"] for route in snapshot["routes"]] == [route_id]
    outside = client.get(f"{PREFIX}/map/operations?south=0&west=0&north=1&east=1").json()
    assert outside["routes"] == []


def test_map_handles_antimeridian(client: TestClient) -> None:
    visible = []
    for longitude in (179.9, -179.9, 25):
        result = client.post(
            f"{PREFIX}/orders",
            json=PAYLOAD | {"customer_location": {"latitude": 12, "longitude": longitude}},
        )
        assert result.status_code == 201
        if longitude != 25:
            visible.append(result.json()["order"]["id"])

    snapshot = client.get(f"{PREFIX}/map/operations?south=10&west=179&north=14&east=-179").json()
    assert {order["id"] for order in snapshot["orders"]} == set(visible)


def test_acceptance_and_cancellation_update_stock_and_store_load(
    client: TestClient, db_engine: Engine, seeded: None
) -> None:
    order = client.post(f"{PREFIX}/orders", json=PAYLOAD).json()["order"]
    order_id = UUID(order["id"])
    store_id = demo_id("store:0")
    stock_id = demo_id("store:0:SKU-MILK-1L")
    settings = Settings.model_construct()

    with Session(db_engine) as session, session.begin():
        transition_order(session, order_id, OrderStatus.ACCEPTED, settings, store_id=store_id)
    with Session(db_engine) as session:
        assert session.get(InventoryItem, stock_id).reserved_quantity == 2
        assert session.get(Store, store_id).current_load == 1

    with Session(db_engine) as session, session.begin():
        transition_order(session, order_id, OrderStatus.CANCELLED, settings)
    with Session(db_engine) as session:
        assert session.get(InventoryItem, stock_id).reserved_quantity == 0
        assert session.get(Store, store_id).current_load == 0
    assert client.get(f"{PREFIX}/orders/{order_id}/eta").json()["eta_status"] == "unavailable"


def test_assignment_enforces_rider_break_and_pickup_consumes_stock(
    client: TestClient, db_engine: Engine, seeded: None
) -> None:
    order_id = UUID(client.post(f"{PREFIX}/orders", json=PAYLOAD).json()["order"]["id"])
    store_id = demo_id("store:0")
    stock_id = demo_id("store:0:SKU-MILK-1L")
    rider_id = demo_id("rider:2")
    now = utc_now()
    settings = Settings.model_construct()
    with Session(db_engine) as session, session.begin():
        stock_before = session.get(InventoryItem, stock_id).available_quantity
        transition_order(session, order_id, OrderStatus.ACCEPTED, settings, store_id=store_id)
        for state in (OrderStatus.PICKING, OrderStatus.READY_FOR_DISPATCH):
            transition_order(session, order_id, state, settings)
        rider = session.get(Rider, rider_id)
        rider.break_due_at = now
        with pytest.raises(ValueError, match="eligible rider"):
            transition_order(
                session, order_id, OrderStatus.ASSIGNED, settings, rider_id=rider_id, now=now
            )
        rider.break_due_at = now + timedelta(minutes=10)
        transition_order(
            session, order_id, OrderStatus.ASSIGNED, settings, rider_id=rider_id, now=now
        )
        for state in (OrderStatus.PICKED_UP, OrderStatus.OUT_FOR_DELIVERY, OrderStatus.DELIVERED):
            transition_order(session, order_id, state, settings, now=now)

    with Session(db_engine) as session:
        stock = session.get(InventoryItem, stock_id)
        assert stock.available_quantity == stock_before - 2
        assert stock.reserved_quantity == 0
        assert session.get(Store, store_id).current_load == 0
        rider = session.get(Rider, rider_id)
        assert rider.current_order_count == 0 and rider.status == RiderStatus.AVAILABLE

    assert client.get(f"{PREFIX}/orders/{order_id}").json()["status"] == "delivered"


@pytest.mark.parametrize(
    "path", ["/orders/{id}", "/orders/{id}/eta", "/stores/{id}", "/riders/{id}"]
)
def test_missing_entities_are_404(client: TestClient, path: str) -> None:
    response = client.get(PREFIX + path.format(id=uuid4()))
    assert response.status_code == 404
    assert response.json()["error"]["code"] == "NOT_FOUND"


@pytest.mark.parametrize(
    "extra",
    [
        {"customer_location": {"latitude": 93, "longitude": 0}},
        {"items": [{"sku_id": "SKU-MILK-1L", "quantity": 0}]},
        {"items": [{"sku_id": "SKU-MILK-1L", "quantity": 2_147_483_647}] * 2},
    ],
)
def test_invalid_order_payload_is_rejected_before_any_write(
    client: TestClient, extra: dict
) -> None:
    response = client.post(f"{PREFIX}/orders", json=PAYLOAD | extra)
    assert response.status_code == 422
    assert response.json()["error"]["code"] == "VALIDATION_ERROR"
    assert client.get(f"{PREFIX}/orders").json()["total"] == 0
