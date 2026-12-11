from datetime import datetime
from time import monotonic, sleep
from uuid import UUID, uuid4

from sqlalchemy.orm import Session

from app.models.simulation import SimulationRun, SimulationScenario
from app.simulation.engine import timestamp

PREFIX = "/api/v1"
RUNS = f"{PREFIX}/simulations"
COMPARISON = f"{PREFIX}/analytics/comparison"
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
        demand_profile=[
            {"starts_at_seconds": 0, "ends_at_seconds": 3600, "demand_multiplier": 1}
        ],
    )
    url = f"{RUNS}/{run['id']}"
    active_ids = set()
    delivered_ids = set()
    saw_live_delivery = False
    deadline = monotonic() + 15
    while monotonic() < deadline:
        detail = client.get(url).json()
        assert detail["status"] != "failed"
        result = client.get(f"{url}/orders", params={"page_size": 100})
        if result.status_code == 200:
            orders = result.json()["items"]
            active_ids.update(
                order["id"] for order in orders if order["status"] not in {"delivered", "cancelled"}
            )
            delivered_ids.update(order["id"] for order in orders if order["status"] == "delivered")
        if detail["status"] == "running" and detail["live_metrics"]:
            saw_live_delivery |= detail["live_metrics"]["delivered_order_count"] > 0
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
        demand_profile=[
            {"starts_at_seconds": 0, "ends_at_seconds": 3600, "demand_multiplier": 1}
        ],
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
    assert sum(fleet[key] for key in (
        "available_rider_count", "busy_rider_count", "on_break_rider_count", "offline_rider_count"
    )) == PAYLOAD["rider_count"]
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
        stopped_at = timestamp(final["elapsed_seconds"])
        if saved and datetime.fromisoformat(saved["recorded_at"]) == stopped_at:
            break
        sleep(0.04)
    else:
        raise AssertionError("Stop did not save the final checkpoint")

    delivered = client.get(f"{url}/orders", params={"status": "delivered"}).json()
    assert delivered["total"] == saved["delivered_order_count"] > 0
    assert client.get(url).json()["status"] == "cancelled"


def test_missing_runs_and_invalid_config(client):
    missing = uuid4()
    assert client.get(f"{RUNS}/{missing}").status_code == 404
    assert client.get(f"{RUNS}/{missing}/metrics").status_code == 404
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
