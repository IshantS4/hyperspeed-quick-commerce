from collections import Counter
from contextlib import ExitStack
from datetime import timedelta
from uuid import uuid4

import pytest
from sqlalchemy import event
from sqlalchemy.orm.attributes import NO_VALUE

from app.core.config import Settings
from app.domain.enums import DispatchMode, DisruptionType, OrderStatus, RiderStatus, StoreStatus
from app.domain.state_machine import validate_order_transition
from app.metrics.kpi import DecisionLatency, calculate_kpis
from app.models import InventoryItem, Order, Rider, Store
from app.schemas.simulation import ScheduledDisruption, SimulationCreateRequest
from app.simulation.engine import SimulationEngine, timestamp
from app.simulation.generator import ScenarioGenerator, create_scenario, normalize_disruption


def scenario(**overrides):
    options = {
        "scenario_duration_hours": 1,
        "rider_count": 8,
        "orders_per_day": 720,
        "sku_count": 6,
        "scheduled_disruptions": [],
        **overrides,
    }
    return create_scenario(SimulationCreateRequest(**options), Settings.model_construct(), uuid4())


def operational_kpis(engine):
    return {
        key: value
        for key, value in engine.kpis().model_dump().items()
        if not key.startswith("decision_latency")
    }


def order_inputs(engine):
    return {
        order.id: (
            order.placed_at,
            order.sla_deadline_at,
            order.customer_location,
            order.priority,
            [(item.sku_id, item.quantity) for item in order.items],
        )
        for order in engine.placed.values()
    }


def disruption(kind, offset, **kwargs):
    return normalize_disruption(
        ScheduledDisruption(disruption_type=kind, starts_at_seconds=offset, **kwargs), offset
    )


def audit_safety(engine):
    transitions = Counter()

    def check_transition(order, status, previous, initiator):
        if previous is NO_VALUE:
            assert status == OrderStatus.PLACED
        else:
            validate_order_transition(previous, status)
            transitions[status] += 1

    def check_inventory(item, available, previous, initiator):
        assert 0 <= (item.reserved_quantity or 0) <= available

    def check_store_load(store, load, previous, initiator):
        assert 0 <= load <= store.load_capacity

    def check_rider_load(rider, orders, previous, initiator):
        assert 0 <= orders <= rider.max_order_capacity
        if previous is not NO_VALUE and orders > previous:
            assert rider.status == RiderStatus.AVAILABLE
            assert not engine.clocks[rider.id].on_break
            assert rider.on_shift_since <= timestamp(engine.now) < rider.break_due_at

    listeners = (
        (Order.status, check_transition),
        (InventoryItem.available_quantity, check_inventory),
        (Store.current_load, check_store_load),
        (Rider.current_order_count, check_rider_load),
    )
    assert all(
        0 <= item.reserved_quantity <= item.available_quantity
        for stock in engine.data.stock.values()
        for item in stock.values()
    )
    with ExitStack() as stack:
        for attribute, listener in listeners:
            event.listen(attribute, "set", listener)
            stack.callback(event.remove, attribute, "set", listener)
        engine.advance(engine.duration, inclusive=True)
    assert transitions[OrderStatus.ASSIGNED] > 0
    assert transitions[OrderStatus.DELIVERED] == engine.kpis().delivered_order_count > 0
    return transitions


@pytest.mark.parametrize("mode", list(DispatchMode))
def test_disrupted_simulation_preserves_hard_constraints(mode):
    config = scenario(scheduled_disruptions=None)
    engine = SimulationEngine(config, uuid4(), mode)
    audit_safety(engine)
    assert len(engine.service_areas) == 3
    assert all(engine.service_area_owners.values())
    assert all(
        order.assigned_store_id == engine.service_area_owners[order.id]
        for order in engine.placed.values()
        if order.assigned_store_id is not None
    )
    assert {event.disruption_type for event in engine.events_by_id.values()} == {
        DisruptionType.DEMAND_SURGE,
        DisruptionType.RAIN,
        DisruptionType.STORE_STOCK_OUT,
    }


@pytest.mark.parametrize("mode", list(DispatchMode))
def test_order_waits_for_its_service_area_store_when_it_is_closed(mode):
    engine = SimulationEngine(scenario(), uuid4(), mode, concurrent_orders=1)
    owner, *other_stores = engine.data.stores.values()
    order = engine.data.orders[0]
    order.latitude, order.longitude = owner.latitude, owner.longitude
    owner.status = StoreStatus.CLOSED
    engine.advance(60, inclusive=True)

    assert engine.service_area_owners[order.id] == owner.id
    assert all(store.status == StoreStatus.OPEN for store in other_stores)
    assert order.assigned_store_id is None
    assert order.id in engine.pending

    owner.status = StoreStatus.OPEN
    engine.advance(120, inclusive=True)
    assert order.assigned_store_id == owner.id


def test_demo_scale_and_peak_generation():
    config = create_scenario(SimulationCreateRequest(), Settings.model_construct(), uuid4())
    generator = ScenarioGenerator(config)
    data = generator.generate()
    assert config.random_seed == 42
    assert (len(data.stores), len(data.riders), len(data.orders), config.sku_count) == (
        3,
        30,
        2000,
        40,
    )
    assert all(len(inventory) == 40 for inventory in data.stock.values())

    def count(left, right):
        return sum(
            timestamp(left * 3600) <= order.placed_at < timestamp(right * 3600)
            for order in data.orders
        )

    assert count(17, 22) > count(0, 5)
    assert len({order.delivery_address_label for order in data.orders}) > 10
    assert {event.disruption_type for event in config.disruptions} == {
        DisruptionType.DEMAND_SURGE,
        DisruptionType.RAIN,
        DisruptionType.STORE_STOCK_OUT,
    }


def test_seeded_reproducibility_and_policy_parity():
    schedule = [
        disruption(kind, index * 300 + 100, duration_seconds=450)
        for index, kind in enumerate(DisruptionType)
    ]
    config = scenario(scheduled_disruptions=schedule)
    engines = [
        SimulationEngine(config, uuid4(), mode)
        for mode in (DispatchMode.OPTIMIZED, DispatchMode.OPTIMIZED, DispatchMode.BASELINE)
    ]
    first, second, baseline = engines
    assert first.data.stock.keys() == baseline.data.stock.keys()
    assert first.routing.provider.providers[0].graph is baseline.routing.provider.providers[0].graph
    for engine in engines:
        engine.advance(engine.duration, inclusive=True)
    assert order_inputs(first) == order_inputs(second) == order_inputs(baseline)
    assert operational_kpis(first) == operational_kpis(second)
    assert first.kpis().delivered_order_count > 0
    assert {event.disruption_type for event in first.events_by_id.values()} == set(DisruptionType)
    assert first.settings.order_sla_seconds == baseline.settings.order_sla_seconds
    assert all(
        all(item.available_quantity >= 0 for item in inventory.values())
        for engine in engines
        for inventory in engine.data.stock.values()
    )


def test_baseline_picks_nearest_store_then_oldest_available_rider():
    engine = SimulationEngine(
        scenario(rider_count=2), uuid4(), DispatchMode.BASELINE, concurrent_orders=1
    )
    engine.advance(0)
    order = engine.data.orders[0]
    nearest = next(iter(engine.data.stores.values()))
    order.latitude, order.longitude = nearest.latitude, nearest.longitude
    earliest = min(engine.data.riders.values(), key=lambda rider: rider.id)
    other = next(rider for rider in engine.data.riders.values() if rider.id != earliest.id)
    other.latitude, other.longitude = nearest.latitude, nearest.longitude
    engine.advance(0, inclusive=True)
    assert order.assigned_store_id == nearest.id
    assert order.assigned_rider_id == earliest.id
    assert len(engine.dispatch_sample.route.order_ids) == 1


def test_rain_changes_active_eta_and_keeps_first_forecast_for_mae():
    config = scenario(rider_count=1)
    engine = SimulationEngine(config, uuid4(), DispatchMode.BASELINE, concurrent_orders=1)
    engine.advance(0, inclusive=True)
    order = engine.data.orders[0]
    first_eta = engine.first_etas[order.id]
    event_id = uuid4()
    engine.schedule_disruption(
        disruption("rain", 1, multiplier=2, duration_seconds=700), event_id, "live"
    )
    engine.advance(2)
    assert engine.dispatch_sample.eta_predictions[0].predicted_eta_at > first_eta
    assert engine.events_by_id[event_id].adaptations[0].affected_order_ids == [order.id]
    engine.advance(1600)
    assert engine.kpis().eta_mae_seconds > 0
    assert engine.first_etas[order.id] == first_eta


@pytest.mark.parametrize("legacy", [False, True])
def test_stock_out_respects_store_policy_and_restores_remaining_stock(legacy):
    config = scenario()
    if legacy:
        config = config.model_copy(update={"algorithm_version": "phase4-1/dispatch-1"})
    engine = SimulationEngine(config, uuid4(), DispatchMode.BASELINE, concurrent_orders=1)
    first_store = next(iter(engine.data.stores.values()))
    order = engine.data.orders[0]
    order.latitude, order.longitude = first_store.latitude, first_store.longitude
    event_id = uuid4()
    sku_list = [item.sku_id for item in order.items]
    engine.schedule_disruption(
        disruption(
            "store_stock_out",
            0,
            duration_seconds=300,
            affected_entity_ids=[first_store.id],
            sku_ids=sku_list,
        ),
        event_id,
        "live",
    )
    engine.advance(2)
    if legacy:
        assert order.assigned_store_id is not None and order.assigned_store_id != first_store.id
    else:
        assert order.assigned_store_id is None
        assert order.id in engine.pending
    assert all(engine.stock_view()[first_store.id][sku].available_quantity == 0 for sku in sku_list)
    engine.advance(301)
    if not legacy:
        assert order.assigned_store_id == first_store.id
    assert all(engine.stock_view()[first_store.id][sku].available_quantity > 0 for sku in sku_list)
    assert engine.events_by_id[event_id].adaptations[0].affected_entity_ids == [first_store.id]


def test_shortage_blocks_new_work_until_rider_returns():
    engine = SimulationEngine(
        scenario(rider_count=1), uuid4(), DispatchMode.BASELINE, concurrent_orders=1
    )
    rider = next(iter(engine.data.riders.values()))
    order = engine.data.orders[0]
    engine.schedule_disruption(
        disruption("rider_shortage", 0, duration_seconds=120, affected_entity_ids=[rider.id]),
        uuid4(),
        "live",
    )
    engine.advance(100)
    assert rider.status == RiderStatus.OFFLINE
    assert order.status == OrderStatus.PLACED
    engine.advance(121)
    assert order.assigned_rider_id == rider.id


def test_surge_adds_orders_only_in_requested_cells_and_window():
    engine = SimulationEngine(scenario(orders_per_day=4800), uuid4(), DispatchMode.OPTIMIZED)
    cells = list(engine.generator.locations_by_cell)[:20]
    cfg = disruption("demand_surge", 100, duration_seconds=1000, multiplier=5, cell_ids=cells)
    event_id = uuid4()
    engine.schedule_disruption(cfg, event_id, "live")
    engine.advance(1100)
    extra = set(engine.placed) - {order.id for order in engine.data.orders}
    assert extra
    assert engine.events_by_id[event_id].adaptations[0].affected_order_count == len(extra)
    assert all(
        timestamp(100) <= engine.placed[key].placed_at < timestamp(1100)
        and engine.placed[key].delivery_address_label in cells
        for key in extra
    )


def test_kpi_denominators_and_units():
    config = scenario().optimization_config
    orders = ScenarioGenerator(scenario()).generate(concurrent_orders=4).orders
    on_time, late, overdue, still_open = orders
    for order, elapsed in ((on_time, 600), (late, 1500)):
        order.delivered_at = order.placed_at + timedelta(seconds=elapsed)
    still_open.sla_deadline_at = timestamp(2000)
    metrics = calculate_kpis(
        at=timestamp(1600),
        orders=orders,
        first_etas={late.id: timestamp(1440)},
        completed_distance_meters=4000,
        traversed_distance_meters=5000,
        working_seconds=1800,
        available_seconds=3600,
        latencies=[DecisionLatency(2, 4), DecisionLatency(3, 3)],
        config=config,
    )
    assert (metrics.delayed_order_count, metrics.outstanding_sla_breach_order_count) == (1, 1)
    assert metrics.undelivered_order_count == 2
    assert metrics.average_delivery_time_minutes == 17.5
    assert metrics.on_time_delivery_percent == 50
    assert metrics.total_distance_km == 4
    assert metrics.cost_per_order_inr == 30
    assert metrics.orders_per_rider_hour == 2
    assert metrics.rider_utilization_percent == 50
    assert metrics.eta_mae_minutes == 1
    assert metrics.decision_latency_total_seconds == 5
    assert metrics.decision_latency_p95_seconds == pytest.approx(2.95)
    assert metrics.decision_latency_per_order_p50_seconds == 0.75
    assert metrics.decision_latency_per_order_seconds == pytest.approx(5 / 7)
