from concurrent.futures import ThreadPoolExecutor
from datetime import timedelta
from threading import Barrier
from uuid import uuid4

import pytest
from pydantic import SecretStr
from redis import Redis
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.config import Settings
from app.domain.enums import DispatchMode, OrderStatus, RiderStatus, StoreStatus
from app.models import (
    DispatchAssignment,
    DispatchPlan,
    EtaPrediction,
    InventoryItem,
    Order,
    OrderBatch,
    Rider,
    RoutePlan,
    RouteStop,
    Store,
)
from app.models.base import utc_now
from app.models.simulation import SimulationRun, SimulationScenario
from app.optimization.geo_grid import GeoGridIndex, RedisGeoGridAdapter
from app.optimization.geo_utils import unproject
from app.schemas.dispatch import DispatchOptimizeRequest
from app.services import dispatch_service
from app.services.orders import transition_order

PREFIX = "/api/v1"
OPTIMIZE = PREFIX + "/dispatch/optimize"
SKU = "SKU-DISPATCH"


def seed_fleet(db_engine, *, stock=5, load_capacity=10, rider_count=2, store_code="DS") -> str:
    with Session(db_engine) as session, session.begin():
        store = Store(
            store_code=store_code,
            name=store_code,
            is_simulated=True,
            status=StoreStatus.OPEN,
            current_load=0,
            load_capacity=load_capacity,
            **unproject(0, 0).model_dump(),
        )
        session.add(store)
        session.flush()
        session.add(InventoryItem(store_id=store.id, sku_id=SKU, available_quantity=stock))
        now = utc_now()
        for number in range(rider_count):
            session.add(
                Rider(
                    rider_code=f"{store_code}-{number}",
                    name=f"Rider {number}",
                    is_simulated=True,
                    status=RiderStatus.AVAILABLE,
                    current_order_count=0,
                    max_order_capacity=3,
                    on_shift_since=now - timedelta(hours=1),
                    break_due_at=now + timedelta(hours=1),
                    workload_seconds_today=0,
                    **unproject(0, 0).model_dump(),
                )
            )
        return str(store.id)


def place_order(client, x=550, quantity=1) -> str:
    response = client.post(
        PREFIX + "/orders",
        json={
            "customer_location": unproject(x, 0).model_dump(),
            "delivery_address_label": "Test zone",
            "items": [{"sku_id": SKU, "quantity": quantity}],
            "is_simulated": True,
        },
    )
    assert response.status_code == 201
    return response.json()["order"]["id"]


def test_dispatch_round_trip_persists_batch_route_eta_stock_and_status(client, db_engine) -> None:
    store_id = seed_fleet(db_engine)
    orders = [place_order(client, x=550), place_order(client, x=590)]
    response = client.post(OPTIMIZE, json={"mode": "optimized", "order_ids": orders})
    assert response.status_code == 200
    plan = response.json()
    assert plan["is_simulated"] and plan["unassigned_order_ids"] == []
    assert plan["diagnostics"]["mode"] == "optimized"
    assert plan["diagnostics"]["solver_status"] == "optimal"
    assert plan["diagnostics"]["decision_latency_seconds"] > 0
    assert client.get(f"{PREFIX}/dispatch/plans/{plan['dispatch_plan_id']}").json() == plan
    (assignment,) = plan["assignments"]
    assert assignment["store_id"] == store_id
    assert assignment["batch_id"]
    assert set(assignment["order_ids"]) == set(orders)
    with Session(db_engine) as session:
        stock = session.scalars(select(InventoryItem)).one()
        assert stock.reserved_quantity == 2
        assert stock.available_quantity == 5
        assert stock.store.current_load == 2
        batch = session.scalars(select(OrderBatch)).one()
        assert batch.estimated_savings_seconds > 0
        route = session.scalars(select(RoutePlan)).one()
        assert route.routing_mode == "local_graph"
        assert [stop.stop_type for stop in route.stops] == [
            "pickup",
            "pickup",
            "delivery",
            "delivery",
        ]
        assert route.rider.status == RiderStatus.ASSIGNED
        assert route.rider.current_order_count == 2
    for order_id in orders:
        order = client.get(f"{PREFIX}/orders/{order_id}").json()
        eta = client.get(f"{PREFIX}/orders/{order_id}/eta").json()
        assert order["status"] == "assigned"
        assert order["predicted_eta_at"] == eta["eta"]["predicted_eta_at"]
        assert eta["eta_status"] == "available"
    duplicate = client.post(OPTIMIZE, json={"mode": "optimized", "order_ids": orders}).json()
    assert duplicate["assignments"] == []
    assert duplicate["unassigned_order_ids"] == orders


@pytest.mark.parametrize(
    ("stock", "load_capacity", "rider_count", "reason"),
    [
        (1, 5, 2, "INSUFFICIENT_STOCK"),
        (5, 1, 2, "STORE_LOAD_LIMIT"),
        (5, 5, 1, "RIDER_UNAVAILABLE"),
    ],
)
def test_overlapping_cycles_enforce_stock_store_and_rider_limits(
    client,
    db_engine,
    stock,
    load_capacity,
    rider_count,
    reason,
) -> None:
    seed_fleet(db_engine, stock=stock, load_capacity=load_capacity, rider_count=rider_count)
    order_ids = [place_order(client), place_order(client)]
    barrier = Barrier(2)

    def optimize(order_id):
        barrier.wait(timeout=5)
        response = client.post(OPTIMIZE, json={"mode": "optimized", "order_ids": [order_id]})
        assert response.status_code == 200
        return response.json()

    with ThreadPoolExecutor(max_workers=2) as workers:
        plans = list(workers.map(optimize, order_ids))
    assert sorted(len(plan["assignments"]) for plan in plans) == [0, 1]
    (rejected,) = [order for plan in plans for order in plan["unassigned_orders"]]
    assert reason in {entry["code"] for entry in rejected["decision_reasons"]}
    with Session(db_engine) as session:
        assert session.scalars(select(InventoryItem)).one().reserved_quantity == 1
        assert session.scalars(select(Store)).one().current_load == 1
        assert session.scalar(select(func.count()).select_from(DispatchAssignment)) == 1


def test_dispatch_failure_rolls_back_every_write(client, db_engine, monkeypatch) -> None:
    seed_fleet(db_engine)
    order_ids = [place_order(client, x=550), place_order(client, x=590)]
    queue_events = dispatch_service.queue_dispatch_events

    def fail_after_flush(_session, plan, store_loads):
        assert len(plan.assignments) == 1
        assert plan.assignments[0].batch_id is not None
        queue_events(_session, plan, store_loads)
        raise RuntimeError("Injected after plan, ETA, and reservation were flushed")

    monkeypatch.setattr(dispatch_service, "queue_dispatch_events", fail_after_flush)
    with pytest.raises(RuntimeError, match="Injected after plan"):
        client.post(OPTIMIZE, json={"mode": "optimized", "order_ids": order_ids})
    with Session(db_engine) as session:
        for model in (
            DispatchPlan,
            DispatchAssignment,
            RoutePlan,
            RouteStop,
            OrderBatch,
            EtaPrediction,
        ):
            assert session.scalar(select(func.count()).select_from(model)) == 0
        assert session.scalars(select(InventoryItem)).one().reserved_quantity == 0
        assert session.scalars(select(Store)).one().current_load == 0
        assert {rider.status for rider in session.scalars(select(Rider))} == {RiderStatus.AVAILABLE}
        assert all(
            order.status == OrderStatus.PLACED and order.assigned_rider_id is None
            for order in session.scalars(select(Order))
        )


@pytest.mark.parametrize("status", (OrderStatus.ACCEPTED, OrderStatus.READY_FOR_DISPATCH))
def test_existing_reservation_is_reused_even_when_store_is_full(client, db_engine, status) -> None:
    seed_fleet(db_engine, stock=1, load_capacity=1)
    order_id = place_order(client)
    settings = Settings.model_construct()
    with Session(db_engine) as session, session.begin():
        order = session.scalars(select(Order)).one()
        store_id = session.scalars(select(Store.id)).one()
        transition_order(session, order.id, OrderStatus.ACCEPTED, settings, store_id=store_id)
        if status == OrderStatus.READY_FOR_DISPATCH:
            transition_order(session, order.id, OrderStatus.PICKING, settings)
            transition_order(session, order.id, status, settings)
    response = client.post(OPTIMIZE, json={"mode": "baseline", "order_ids": [order_id]})
    assert response.status_code == 200
    plan = response.json()
    assert len(plan["assignments"]) == 1
    assert plan["diagnostics"]["mode"] == "baseline"
    with Session(db_engine) as session:
        assert session.scalars(select(InventoryItem)).one().reserved_quantity == 1
        assert session.scalars(select(Store)).one().current_load == 1


def test_dispatch_scope_and_not_found(client, db_engine) -> None:
    seed_fleet(db_engine)
    demo_order = place_order(client)
    run_order = place_order(client)
    with Session(db_engine) as session, session.begin():
        scenario = SimulationScenario(
            name="Dispatch",
            description="Scoped test",
            random_seed=42,
            config_version="1",
            config_snapshot={},
        )
        session.add(scenario)
        session.flush()
        run = SimulationRun(
            scenario_id=scenario.id,
            scenario_config_snapshot={},
            status="running",
            mode="optimized",
            algorithm_version="1",
        )
        session.add(run)
        session.flush()
        run_id = str(run.id)
        session.scalars(select(Order).where(Order.id == run_order)).one().simulation_run_id = run.id
    assert client.get(f"{PREFIX}/dispatch/plans/{uuid4()}").status_code == 404
    assert (
        client.post(
            OPTIMIZE,
            json={
                "mode": "optimized",
                "simulation_run_id": str(uuid4()),
            },
        ).status_code
        == 404
    )
    response = client.post(OPTIMIZE, json={"mode": "optimized", "simulation_run_id": run_id})
    assert response.status_code == 200
    assert response.json()["assignments"][0]["order_ids"] == [run_order]
    assert client.get(f"{PREFIX}/orders/{demo_order}").json()["status"] == "placed"


def test_socket_receives_committed_plan_and_order_events(client, db_engine) -> None:
    seed_fleet(db_engine)
    order_id = place_order(client)
    with client.websocket_connect(PREFIX + "/ws/operations") as socket:
        plan = client.post(OPTIMIZE, json={"mode": "optimized", "order_ids": [order_id]}).json()
        event = socket.receive_json()
        assert event["event"] == "dispatch.plan_created"
        assert event["data"]["dispatch_plan_id"] == plan["dispatch_plan_id"]
        assert client.get(f"{PREFIX}/dispatch/plans/{plan['dispatch_plan_id']}").status_code == 200
        received = [event] + [socket.receive_json() for _ in range(7)]
        assert [event["sequence"] for event in received] == list(range(1, 9))
        assert [event["event"] for event in received] == [
            "dispatch.plan_created",
            "dispatch.assignment_updated",
            "route.updated",
            "rider.status_updated",
            "store.load_updated",
            "store.inventory_updated",
            "order.status_updated",
            "order.eta_updated",
        ]
        assert received[-1]["data"]["order_id"] == order_id


def test_redis_adapter_reads_and_updates_spatial_membership() -> None:
    with Redis.from_url(Settings().redis_url.get_secret_value(), decode_responses=True) as client:
        adapter = RedisGeoGridAdapter(client)
        grid = GeoGridIndex(redis_adapter=adapter)
        rider = uuid4()
        first, second = unproject(1, 1), unproject(505, 1)
        try:
            grid.add("rider", rider, first)
            assert grid.cell(first).rider_ids == [rider]
            grid.update("rider", rider, second)
            assert grid.cell(first).rider_ids == []
            assert grid.cell(second).rider_ids == [rider]
            assert not grid.degraded
            client.delete(adapter.key)
            assert grid.cell(second).rider_ids == [rider]
            assert grid.degraded
        finally:
            client.delete(adapter.key)


def test_disconnected_redis_marks_plan_degraded(client, db_engine) -> None:
    settings = Settings.model_construct(
        geo_grid_redis_enabled=True,
        redis_url=SecretStr("redis://127.0.0.1:1/0"),
    )
    seed_fleet(db_engine)
    place_order(client)
    with Session(db_engine) as session, session.begin():
        plan = dispatch_service.optimize_dispatch(
            session, DispatchOptimizeRequest(mode=DispatchMode.OPTIMIZED), settings
        )
        assert len(plan.assignments) == 1
        assert plan.diagnostics.geo_grid_status == "degraded"
