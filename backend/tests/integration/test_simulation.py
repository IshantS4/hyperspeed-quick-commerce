from collections import Counter
from datetime import datetime, timedelta
from itertools import combinations
from time import monotonic, sleep
from uuid import UUID, uuid4

from sqlalchemy.orm import Session

from app.models.simulation import SimulationRun, SimulationScenario
from app.optimization.geo_utils import distance_meters
from app.schemas.common import Coordinate
from app.schemas.operations import SimulationServiceArea
from app.simulation.engine import timestamp
from app.simulation.service_areas import owning_store
from app.simulation.simulation_2_catalog import PRODUCT_PRICES_INR

PREFIX = "/api/v1"
RUNS = f"{PREFIX}/simulations"
COMPARISON = f"{PREFIX}/analytics/comparison"
MAP_HISTORY = f"{PREFIX}/map/simulation-history"
PAYLOAD = {
    "name": "Paired integration run",
    "random_seed": 42,
    "store_count": 3,
    "rider_count": 8,
    "orders_per_day": 720,
    "sku_count": 6,
    "scenario_duration_hours": 1,
    "scheduled_disruptions": [
        {"disruption_type": kind, "starts_at_seconds": 300 + i * 100, "duration_seconds": 180}
        for i, kind in enumerate(("rain", "store_stock_out", "demand_surge", "rider_shortage"))
    ],
}


def create(client, mode="optimized", **overrides):
    response = client.post(RUNS, params={"mode": mode}, json={**PAYLOAD, **overrides})
    assert response.status_code == 202, response.text
    body = response.json()
    assert body["status"] == "queued" and body["kpi_summary"] is None
    return body


def wait_for_status(client, run_id, expected):
    deadline = monotonic() + 15
    while monotonic() < deadline:
        response = client.get(f"{RUNS}/{run_id}")
        assert response.status_code == 200
        run = response.json()
        if run["status"] == expected:
            return run
        assert run["status"] in ("queued", "running"), run
        sleep(0.03)
    raise AssertionError(f"Run {run_id} did not reach {expected}")


def test_paired_runs_history_metrics_and_comparison(client, db_engine):
    baseline = create(client, "baseline")
    optimized = create(client)
    baseline_id, optimized_id = baseline["id"], optimized["id"]
    assert baseline_id != optimized_id
    before = wait_for_status(client, baseline_id, "completed")
    after = wait_for_status(client, optimized_id, "completed")
    assert before["routing_mode"] == after["routing_mode"] == "local_graph"
    assert before["elapsed_seconds"] == after["elapsed_seconds"] == 3600
    assert before["progress_percent"] == after["progress_percent"] == 100
    assert before["dispatch_sample"]["route"]["order_ids"]
    assert len(after["disruptions"]) == 4
    assert all(event["adaptations"] for event in after["disruptions"])
    started_at = datetime.fromisoformat(after["started_at"])
    assert all(
        datetime.fromisoformat(event["occurred_at"])
        == started_at + timedelta(seconds=event["starts_at_seconds"])
        for event in after["disruptions"]
    )
    metrics = client.get(f"{RUNS}/{optimized_id}/metrics", params={"page_size": 100}).json()
    assert metrics["total"] == len(metrics["items"]) > 1
    assert metrics["items"][-1] == after["kpi_summary"]
    runs = client.get(RUNS, params={"status": "completed", "page_size": 1}).json()
    assert runs["total"] == 2 and runs["items"][0]["id"] == optimized_id
    assert client.get(f"{RUNS}?status=running").json()["items"] == []

    query = {"baseline_run_id": baseline_id, "optimized_run_id": optimized_id}
    response = client.get(COMPARISON, params=query)
    assert response.status_code == 200, response.text
    result = response.json()
    assert client.get(f"{RUNS}/{optimized_id}/comparison").json() == result
    assert result["baseline"] == before["kpi_summary"]
    assert result["optimized"] == after["kpi_summary"]
    matched = result["matched_deliveries"]
    assert (
        0
        < matched["delivered_order_count"]
        <= min(
            before["kpi_summary"]["delivered_order_count"],
            after["kpi_summary"]["delivered_order_count"],
        )
    )
    assert matched["eta_order_count"] == matched["delivered_order_count"]
    field = "delivered_order_count"
    expected_delta = (result["optimized"][field] / result["baseline"][field] - 1) * 100
    assert abs(result["delta_percent"][field] - expected_delta) < 1e-9
    assert (
        client.get(COMPARISON, params={**query, "optimized_run_id": baseline_id}).status_code == 409
    )

    repeat = create(client, random_seed=42)
    assert repeat["id"] != optimized_id
    wait_for_status(client, repeat["id"], "completed")
    assert client.get(f"{RUNS}/{optimized_id}").json() == after
    different = create(client, random_seed=43)
    wait_for_status(client, different["id"], "completed")
    assert (
        client.get(COMPARISON, params={**query, "optimized_run_id": different["id"]}).status_code
        == 409
    )
    with Session(db_engine) as session:
        row = session.get(SimulationRun, UUID(optimized_id))
        source = session.get(SimulationScenario, row.scenario_id)
        assert row.random_seed == source.random_seed == 42
        assert row.algorithm_version == source.algorithm_version == after["algorithm_version"]
        assert row.scenario_config_snapshot == source.config_snapshot == after["scenario"]
    optimized_history = client.get(MAP_HISTORY, params={"run_id": optimized_id}).json()
    with Session(db_engine) as session, session.begin():
        row = session.get(SimulationRun, UUID(optimized_id))
        row.analytics_summary = None
    replayed = client.get(MAP_HISTORY, params={"run_id": optimized_id}).json()
    assert replayed["demand_cells"] == optimized_history["demand_cells"]
    assert replayed["placed_order_count"] == optimized_history["placed_order_count"]


def test_live_disruptions_publish_only_visible_committed_records(client):
    with client.websocket_connect(f"{PREFIX}/ws/operations") as socket:
        run = create(client, simulation_seconds_per_wall_second=600, scheduled_disruptions=[])
        run_id = run["id"]
        wait_for_status(client, run_id, "running")
        while True:
            message = socket.receive_json()
            if message["data"].get("run_id") == run_id:
                assert message["event"] == "simulation.started"
                break
        ids = set()
        for kind in ("rain", "demand_surge", "rider_shortage", "store_stock_out"):
            response = client.post(
                f"{RUNS}/{run_id}/disruptions",
                json={"disruption_type": kind, "duration_seconds": 120},
            )
            assert response.status_code == 201, response.text
            event = response.json()
            assert event["trigger"] == "live"
            ids.add(event["id"])
        seen = set()
        event_names = {"simulation.started"}
        for _ in range(120):
            update = socket.receive_json()
            if update["data"].get("run_id") == run_id:
                event_names.add(update["event"])
            if (
                update["event"] == "simulation.disruption_triggered"
                and update["data"].get("run_id") == run_id
            ):
                event_id = update["data"]["id"]
                seen.add(event_id)
                saved = client.get(f"{RUNS}/{run_id}").json()["disruptions"]
                assert event_id in {row["id"] for row in saved}
            if update["event"] == "simulation.completed" and update["data"].get("run_id") == run_id:
                break
        assert seen == ids
        assert {
            "simulation.started",
            "simulation.disruption_triggered",
            "simulation.progress_updated",
            "simulation.metrics_updated",
            "simulation.completed",
        } <= event_names
        completed = wait_for_status(client, run_id, "completed")
        assert {event["id"] for event in completed["disruptions"]} == ids
        assert all(len(event["adaptations"]) >= 2 for event in completed["disruptions"])
        assert (
            client.post(
                f"{RUNS}/{run_id}/disruptions", json={"disruption_type": "rain"}
            ).status_code
            == 409
        )

    replayable_fields = {
        "disruption_type",
        "starts_at_seconds",
        "duration_seconds",
        "multiplier",
        "affected_entity_ids",
        "sku_ids",
        "cell_ids",
    }
    replay = [{key: event[key] for key in replayable_fields} for event in completed["disruptions"]]
    baseline = create(client, "baseline", scheduled_disruptions=replay)
    wait_for_status(client, baseline["id"], "completed")
    response = client.get(
        COMPARISON, params={"baseline_run_id": baseline["id"], "optimized_run_id": run_id}
    )
    assert response.status_code == 200, response.text


def test_orders_and_live_metrics_follow_running_simulation(client):
    run = create(
        client,
        simulation_seconds_per_wall_second=600,
        scheduled_disruptions=[],
        demand_profile=[{"starts_at_seconds": 0, "ends_at_seconds": 3600, "demand_multiplier": 1}],
    )
    url = f"{RUNS}/{run['id']}"
    active_ids = set()
    delivered_ids = set()
    saw_live_delivery = False
    deadline = monotonic() + 15
    while monotonic() < deadline:
        report = client.get(f"{url}/analytics").json()
        detail = report["run"]
        assert detail["status"] != "failed"
        result = client.get(f"{url}/orders", params={"page_size": 100})
        if result.status_code == 200:
            orders = result.json()["items"]
            active_ids.update(
                order["id"] for order in orders if order["status"] not in {"delivered", "cancelled"}
            )
            delivered_ids.update(order["id"] for order in orders if order["status"] == "delivered")
        if detail["status"] == "running" and detail["live_metrics"]:
            saw_live_delivery |= (
                detail["live_metrics"]["delivered_order_count"] > 0
                and report["activity"] is not None
                and report["activity"]["order_counts"].get("delivered", 0) > 0
            )
        if detail["status"] == "completed" and result.is_success:
            break
        sleep(0.04)
    else:
        raise AssertionError("Simulation order feed did not complete")

    assert saw_live_delivery
    assert active_ids & delivered_ids
    delivered = client.get(f"{url}/orders", params={"status": "delivered", "page_size": 1}).json()
    assert delivered["total"] == detail["kpi_summary"]["delivered_order_count"] > 1
    first = delivered["items"][0]
    assert first["delivered_at"] is not None
    detail_orders = client.get(f"{url}/orders", params={"order_id": first["id"]}).json()
    assert detail_orders["items"] == [first]
    assert client.post(f"{url}/stop").status_code == 409
    map_orders = client.get(f"{url}/operations").json()["orders"]
    assert all(order["id"] not in delivered_ids for order in map_orders)


def test_stopping_a_run_preserves_its_partial_results_and_halts_the_clock(client):
    main = create(
        client,
        simulation_seconds_per_wall_second=240,
        scheduled_disruptions=[],
        demand_profile=[{"starts_at_seconds": 0, "ends_at_seconds": 3600, "demand_multiplier": 1}],
    )
    url = f"{RUNS}/{main['id']}"
    wait_for_status(client, main["id"], "running")

    queued = create(client, scheduled_disruptions=[])
    cancelled_queue = client.post(f"{RUNS}/{queued['id']}/stop")
    assert cancelled_queue.status_code == 200
    assert cancelled_queue.json()["status"] == "cancelled"
    assert cancelled_queue.json()["elapsed_seconds"] == 0

    deadline = monotonic() + 12
    while monotonic() < deadline:
        run = client.get(url).json()
        if run["live_metrics"] and run["live_metrics"]["delivered_order_count"]:
            break
        sleep(0.04)
    else:
        raise AssertionError("No live deliveries before stopping")

    fleet = run["live_metrics"]
    assert (
        sum(
            fleet[key]
            for key in (
                "available_rider_count",
                "busy_rider_count",
                "on_break_rider_count",
                "offline_rider_count",
            )
        )
        == PAYLOAD["rider_count"]
    )
    on_duty = fleet["available_rider_count"] + fleet["busy_rider_count"]
    if on_duty:
        busy_share = 100 * fleet["busy_rider_count"] / on_duty
        assert abs(fleet["rider_utilization_percent"] - busy_share) < 1e-9

    stopped = client.post(f"{url}/stop")
    assert stopped.status_code == 200
    stopped = stopped.json()
    assert stopped["status"] == "cancelled"
    assert 0 < stopped["progress_percent"] < 100
    assert stopped["ended_at"] is not None
    assert client.post(f"{url}/stop").json()["ended_at"] == stopped["ended_at"]

    deadline = monotonic() + 8
    while monotonic() < deadline:
        final = client.get(url).json()
        saved = final["kpi_summary"]
        assert final["elapsed_seconds"] == stopped["elapsed_seconds"]
        stopped_at = timestamp(
            final["elapsed_seconds"], datetime.fromisoformat(final["started_at"])
        )
        if saved and datetime.fromisoformat(saved["recorded_at"]) == stopped_at:
            break
        sleep(0.04)
    else:
        raise AssertionError("Stop did not save the final checkpoint")

    delivered = client.get(f"{url}/orders", params={"status": "delivered"}).json()
    assert delivered["total"] == saved["delivered_order_count"] > 0
    assert client.get(url).json()["status"] == "cancelled"
    history = client.get(MAP_HISTORY).json()
    assert history["run_id"] == main["id"]
    assert history["status"] == "cancelled"
    assert history["placed_order_count"] >= delivered["total"]


def test_simulation_2_fulfills_twenty_orders_and_exposes_both_alert_streams(client, db_engine):
    run = create(client, preset="simulation_2", simulation_seconds_per_wall_second=900)
    run_id = run["id"]
    url = f"{RUNS}/{run_id}"
    complete = wait_for_status(client, run_id, "completed")
    assert complete["scenario"]["preset"] == "simulation_2"
    assert complete["scenario"]["sku_count"] == 48
    assert complete["kpi_summary"]["delivered_order_count"] == 20
    deadline = monotonic() + 5
    while monotonic() < deadline:
        orders = client.get(f"{url}/orders", params={"status": "delivered"}).json()
        if orders["total"] == 20:
            break
        sleep(0.04)
    else:
        raise AssertionError("The final order snapshot did not arrive")
    snapshot = client.get(f"{url}/operations").json()
    assert len(snapshot["service_areas"]) == len(snapshot["stores"]) == 3
    assortments = [set(stock) for stock in snapshot["store_inventory"].values()]
    assert len({frozenset(skus) for skus in assortments}) == 3
    assert {len(skus) for skus in assortments} == {42}
    assert len(set.intersection(*assortments)) == 39
    assert {"SKU-041", "SKU-044", "SKU-047"} <= set.intersection(*assortments)
    assert (
        snapshot["sku_names"]["SKU-012"]
        == orders["sku_names"]["SKU-012"]
        == "Alphonso Mangoes (1 kg)"
    )
    assert set(orders["rider_names"].values()) == {rider["name"] for rider in snapshot["riders"]}
    assert len(orders["rider_names"]) == 6
    assert "Kavya Reddy" in orders["rider_names"].values()
    started_at = datetime.fromisoformat(complete["started_at"])
    assert min(datetime.fromisoformat(order["placed_at"]) for order in orders["items"]) == (
        started_at + timedelta(seconds=15)
    )
    assert max(datetime.fromisoformat(order["placed_at"]) for order in orders["items"]) == (
        started_at + timedelta(seconds=5150)
    )
    assert all(
        datetime.fromisoformat(rider["on_shift_since"]) == started_at
        for rider in snapshot["riders"]
    )
    sold: Counter[tuple[str, str]] = Counter()
    for order in orders["items"]:
        for item in order["items"]:
            sold[order["assigned_store_id"], item["sku_id"]] += item["quantity"]
    for store in complete["scenario"]["stores"]:
        store_id = store["store_id"]
        assert any(assigned == store_id for assigned, _ in sold)
        assert snapshot["initial_store_inventory"][store_id] == store["inventory"]
        assert snapshot["store_inventory"][store_id] == {
            sku: initial_quantity - sold[store_id, sku]
            for sku, initial_quantity in store["inventory"].items()
        }
    areas = [SimulationServiceArea.model_validate(area) for area in snapshot["service_areas"]]
    addresses = {area.store_id: [] for area in areas}
    for order in orders["items"]:
        location = Coordinate.model_validate(order["customer_location"])
        owner = owning_store(location, areas)
        assert owner in addresses
        addresses[owner].append(location)
    assert sorted(map(len, addresses.values())) == [5, 7, 8]
    for locations in addresses.values():
        assert all(distance_meters(a, b) > 1500 for a, b in combinations(locations, 2))

    alerts = [alert for alert in orders["dispatch_alerts"] if alert["kind"] == "order_reassigned"]
    assert {alert["reason"] for alert in alerts} >= {
        "insufficient_stock",
        "store_capacity",
        "rider_capacity",
    }
    actual_stores = {order["id"]: order["assigned_store_id"] for order in orders["items"]}
    assert all(actual_stores[alert["order_id"]] == alert["assigned_store_id"] for alert in alerts)
    stock_alert = next(alert for alert in alerts if alert["reason"] == "insufficient_stock")
    assert (
        stock_alert["order_code"]
        and stock_alert["store_name"] != stock_alert["assigned_store_name"]
    )
    assert stock_alert["stock_shortfalls"] == [
        {
            "sku_id": "SKU-012",
            "product_name": "Alphonso Mangoes (1 kg)",
            "requested_quantity": 1,
            "available_quantity": 0,
            "is_carried": True,
        }
    ]
    milk_alert = next(
        entry
        for entry in alerts
        if any(item["sku_id"] == "SKU-001" for item in entry["stock_shortfalls"])
    )
    assert milk_alert["reason"] == "insufficient_stock"
    assert milk_alert["stock_shortfalls"][0]["available_quantity"] == 0
    assert snapshot["store_inventory"][milk_alert["store_id"]]["SKU-001"] == 0
    assert milk_alert["store_id"] != milk_alert["assigned_store_id"]
    milk_stockout = next(
        alert
        for alert in snapshot["dispatch_alerts"]
        if alert["kind"] == "stock_out" and alert["sku_id"] == "SKU-001"
    )
    assert milk_stockout["product_name"] == "Whole Milk (500 mL)"
    assert milk_stockout in orders["dispatch_alerts"]
    assert milk_stockout["store_id"] == milk_alert["store_id"]
    assert actual_stores[milk_stockout["order_id"]] == milk_stockout["store_id"]
    assert datetime.fromisoformat(milk_stockout["occurred_at"]) < datetime.fromisoformat(
        milk_alert["occurred_at"]
    )
    earliest_alert = min(datetime.fromisoformat(entry["occurred_at"]) for entry in alerts)
    assert earliest_alert >= started_at
    overload = next(
        alert for alert in snapshot["dispatch_alerts"] if alert["kind"] == "rider_overload"
    )
    assert overload["store_name"]
    assert len(overload["riders_at_capacity"]) == 2
    assert set(overload["riders_at_capacity"]) <= set(orders["rider_names"].values())

    report = client.get(f"{url}/analytics").json()
    activity = report["activity"]
    sales = sum(
        PRODUCT_PRICES_INR[item["sku_id"]] * item["quantity"]
        for order in orders["items"]
        for item in order["items"]
    )
    assert activity["elapsed_seconds"] == 7200
    assert activity["order_counts"] == {"delivered": 20}
    assert activity["delivered_unit_count"] == 20
    assert activity["final_store_inventory"] == snapshot["store_inventory"]
    assert activity["gross_sales_inr"] == sales
    assert activity["average_order_value_inr"] == sales / 20
    assert activity["reassigned_delivered_order_count"] == len(alerts)
    assert sum(bucket["placed_order_count"] for bucket in activity["buckets"]) == 20
    assert sum(bucket["delivered_order_count"] for bucket in activity["buckets"]) == 20
    assert sum(bucket["gross_sales_inr"] for bucket in activity["buckets"]) == sales
    assert sum(store["delivered_order_count"] for store in activity["stores"]) == 20
    assert sum(store["gross_sales_inr"] for store in activity["stores"]) == sales
    assert client.get(f"{url}/comparison").json() is None
    history = client.get(MAP_HISTORY).json()
    assert history["run_id"] == run_id
    assert history["placed_order_count"] == 20
    assert sum(cell["order_count"] for cell in history["demand_cells"]) == 20
    assert len(history["stores"]) == len(history["service_areas"]) == 3
    assert history["demand_cells"] == activity["demand_cells"]
    assert snapshot["demand_cells"] == history["demand_cells"]
    with Session(db_engine) as session, session.begin():
        row = session.get(SimulationRun, UUID(run_id))
        assert row.analytics_summary == activity
        row.analytics_summary = {
            key: value for key, value in activity.items() if key != "demand_cells"
        }
    assert client.get(MAP_HISTORY, params={"run_id": run_id}).json() == history
    worker = client.app.state.simulation_worker
    with worker.snapshot_lock:
        worker.snapshots.pop(UUID(run_id))
    saved = client.get(f"{url}/operations").json()
    assert saved["store_inventory"] == snapshot["store_inventory"]
    assert saved["initial_store_inventory"] == snapshot["initial_store_inventory"]

    next_run = create(
        client, preset="simulation_2", random_seed=43, simulation_seconds_per_wall_second=15
    )
    next_id = next_run["id"]
    wait_for_status(client, next_id, "running")
    current = client.get(MAP_HISTORY, params={"prefer_running": True}).json()
    assert current["run_id"] == next_id
    assert current["demand_cells"] == []
    assert client.get(MAP_HISTORY).json()["run_id"] == run_id
    deadline = monotonic() + 5
    while monotonic() < deadline:
        response = client.get(f"{RUNS}/{next_id}/operations")
        if response.is_success:
            live = response.json()
            stockout = next(
                (
                    alert
                    for alert in live["dispatch_alerts"]
                    if alert["kind"] == "stock_out" and alert["sku_id"] == "SKU-001"
                ),
                None,
            )
            if stockout:
                break
        sleep(0.04)
    else:
        raise AssertionError("The new run did not publish a live milk stockout")
    store_id = stockout["store_id"]
    assert live["initial_store_inventory"][store_id]["SKU-001"] == 1
    assert live["store_inventory"][store_id]["SKU-001"] == 0
    assert 0 < sum(cell["order_count"] for cell in live["demand_cells"]) < 20
    assert all(
        item["sku_id"] != "SKU-001"
        for alert in live["dispatch_alerts"]
        if alert["kind"] == "order_reassigned"
        for item in alert["stock_shortfalls"]
    )
    assert client.post(f"{RUNS}/{next_id}/stop").status_code == 200


def test_arena_measures_two_paired_workloads_without_publishing_simulation_runs(client):
    before = client.get(RUNS).json()
    result = client.post(f"{PREFIX}/arena/benchmark")
    assert result.status_code == 200, result.text
    assert client.get(RUNS).json() == before
    report = result.json()
    assert len(report["matchups"]) == 2
    assert report["summary"]["hyperspeed_wins"] == 2
    assert report["summary"]["total_demand"] == 96
    for matchup in report["matchups"]:
        baseline, hyperspeed = matchup["baseline"], matchup["hyperspeed"]
        assert baseline["orders_received"] == hyperspeed["orders_received"] == 48
        assert matchup["winner"] == "hyperspeed"
        assert hyperspeed["on_time_deliveries"] > baseline["on_time_deliveries"]
        assert hyperspeed["orders_in_batches"] > baseline["orders_in_batches"]
        assert matchup["matched_deliveries"]["delivered_order_count"] > 0
        assert matchup["observations"]
        assert hyperspeed["gross_sales_inr"] > baseline["gross_sales_inr"]
        assert hyperspeed["peak_waiting_orders"] < baseline["peak_waiting_orders"]
        replay = matchup["replay"]
        assert replay["roads"]
        assert len(replay["orders"]) == 48
        riders = {rider["id"] for rider in replay["riders"]}
        assert len(riders) == matchup["rider_count"]
        for policy in ("baseline", "hyperspeed"):
            frames = replay[policy]["frames"]
            assert [frame["elapsed_seconds"] for frame in frames] == list(range(0, 3601, 30))
            assert frames[0]["gross_sales_inr"] == 0
            assert frames[-1]["gross_sales_inr"] == matchup[policy]["gross_sales_inr"]
            assert frames[-1]["on_time_deliveries"] == matchup[policy]["on_time_deliveries"]
            assert not frames[-1]["active_order_ids"]
            assert all(
                leg["rider_id"] in riders
                and leg["starts_at_seconds"] < leg["ends_at_seconds"]
                and len(leg["geometry"]) > 1
                for leg in replay[policy]["legs"]
            )
        assert any(leg["shared_trip"] for leg in replay["hyperspeed"]["legs"])
    disrupted = report["matchups"][1]
    assert disrupted["hyperspeed"]["stockout_recovered_deliveries"] > 0
    assert any(frame["stockout_store_ids"] for frame in disrupted["replay"]["hyperspeed"]["frames"])
    assert {"stockout", "reroute", "fleet"} <= {
        event["kind"] for event in disrupted["replay"]["hyperspeed"]["events"]
    }
    assert report["summary"]["hyperspeed_on_time"] == sum(
        item["hyperspeed"]["on_time_deliveries"] for item in report["matchups"]
    )
    surge, pressure = report["matchups"]
    rerun = client.post(
        f"{PREFIX}/arena/benchmark",
        params={"previous_surge_seed": surge["seed"], "previous_pressure_seed": pressure["seed"]},
    )
    assert rerun.status_code == 200, rerun.text
    assert rerun.json()["summary"]["hyperspeed_wins"] == 2
    for first, second in zip(report["matchups"], rerun.json()["matchups"], strict=True):
        assert first["seed"] != second["seed"]
        assert [order["location"] for order in first["replay"]["orders"]] != [
            order["location"] for order in second["replay"]["orders"]
        ]
    assert client.get(RUNS).json() == before


def test_missing_runs_and_invalid_config(client):
    missing = uuid4()
    assert client.get(MAP_HISTORY).json() is None
    assert client.get(MAP_HISTORY, params={"run_id": missing}).status_code == 404
    assert client.get(f"{RUNS}/{missing}").status_code == 404
    assert client.get(f"{RUNS}/{missing}/metrics").status_code == 404
    assert client.get(f"{RUNS}/{missing}/analytics").status_code == 404
    assert client.get(f"{RUNS}/{missing}/comparison").status_code == 404
    assert client.get(f"{RUNS}/{missing}/orders").status_code == 404
    assert client.post(f"{RUNS}/{missing}/stop").status_code == 404
    assert (
        client.post(f"{RUNS}/{missing}/disruptions", json={"disruption_type": "rain"}).status_code
        == 404
    )
    assert (
        client.get(
            COMPARISON, params={"baseline_run_id": str(missing), "optimized_run_id": str(missing)}
        ).status_code
        == 404
    )
    assert (
        client.post(
            RUNS,
            json={
                **PAYLOAD,
                "scheduled_disruptions": [{"disruption_type": "rain", "starts_at_seconds": 3600}],
            },
        ).status_code
        == 422
    )
    assert (
        client.post(
            RUNS,
            json={
                **PAYLOAD,
                "scheduled_disruptions": [
                    {
                        "disruption_type": "rider_shortage",
                        "starts_at_seconds": 0,
                        "affected_entity_ids": [str(missing)],
                    }
                ],
            },
        ).status_code
        == 422
    )
