from collections import Counter
from collections.abc import Iterable
from dataclasses import dataclass
from datetime import datetime
from math import ceil
from uuid import UUID

from app.domain.enums import OrderStatus
from app.domain.state_machine import ACTIVE_STATUSES
from app.models import Order, Store
from app.schemas.fleet import Store as StoreResponse
from app.schemas.orders import Order as OrderResponse
from app.schemas.simulation import (
    SimulationActivityBucket,
    SimulationDispatchAlert,
    SimulationRunActivity,
    SimulationScenario,
    SimulationStoreMetrics,
)

from .generator import SIMULATION_START
from .simulation_2_catalog import PRODUCT_PRICES_INR

ACTIVITY_BUCKET_COUNT = 12


@dataclass
class Deliveries:
    count: int = 0
    on_time: int = 0
    seconds: float = 0
    revenue: int = 0

    def add(self, seconds: float, on_time: bool, revenue: int) -> None:
        self.count += 1
        self.on_time += on_time
        self.seconds += seconds
        self.revenue += revenue

    @property
    def average_seconds(self) -> float | None:
        return self.seconds / self.count if self.count else None

    @property
    def on_time_percent(self) -> float | None:
        return 100 * self.on_time / self.count if self.count else None


def build_run_activity(
    scenario: SimulationScenario,
    elapsed_seconds: int,
    orders: Iterable[Order | OrderResponse],
    stores: Iterable[Store | StoreResponse],
    stock_out_counts: dict[UUID, int],
    alerts: Iterable[SimulationDispatchAlert],
    *,
    started_at: datetime = SIMULATION_START,
) -> SimulationRunActivity:
    duration = scenario.simulation_day_seconds
    width = ceil(duration / ACTIVITY_BUCKET_COUNT)
    starts = range(0, duration, width)
    activity = [Deliveries() for _ in starts]
    prices = PRODUCT_PRICES_INR if scenario.preset == "simulation_2" else {}
    store_rows = list(stores)
    store_deliveries = {store.id: Deliveries() for store in store_rows}
    totals = Deliveries()
    placements: Counter[int] = Counter()
    counts: Counter[OrderStatus] = Counter()
    active_by_store: Counter[UUID | None] = Counter()
    units = 0
    reassigned_delivered = 0
    alert_rows = list(alerts)
    reassigned_ids = {alert.order_id for alert in alert_rows if alert.kind == "order_reassigned"}

    def bucket(when: datetime) -> int:
        seconds = int((when - started_at).total_seconds())
        return max(0, min(seconds // width, len(activity) - 1))

    for order in orders:
        counts[order.status] += 1
        placements[bucket(order.placed_at)] += 1
        if order.status in ACTIVE_STATUSES:
            active_by_store[order.assigned_store_id] += 1
        if order.status != OrderStatus.DELIVERED or order.delivered_at is None:
            continue
        reassigned_delivered += order.id in reassigned_ids
        units += sum(item.quantity for item in order.items)
        revenue = sum(prices.get(item.sku_id, 0) * item.quantity for item in order.items)
        seconds = (order.delivered_at - order.placed_at).total_seconds()
        on_time = order.delivered_at <= order.sla_deadline_at
        totals.add(seconds, on_time, revenue)
        activity[bucket(order.delivered_at)].add(seconds, on_time, revenue)
        if order.assigned_store_id in store_deliveries:
            store_deliveries[order.assigned_store_id].add(seconds, on_time, revenue)

    reassigned_in: Counter[UUID | None] = Counter()
    reassigned_out: Counter[UUID] = Counter()
    overloads: Counter[UUID] = Counter()
    for alert in alert_rows:
        if alert.kind == "rider_overload":
            overloads[alert.store_id] += 1
        elif alert.kind == "order_reassigned":
            reassigned_out[alert.store_id] += 1
            reassigned_in[alert.assigned_store_id] += 1

    return SimulationRunActivity(
        elapsed_seconds=elapsed_seconds,
        order_counts=dict(counts),
        delivered_unit_count=units,
        reassigned_delivered_order_count=reassigned_delivered,
        gross_sales_inr=totals.revenue if prices else None,
        average_order_value_inr=totals.revenue / totals.count if prices and totals.count else None,
        buckets=[
            SimulationActivityBucket(
                starts_at_seconds=start,
                ends_at_seconds=min(duration, start + width),
                placed_order_count=placements[index],
                delivered_order_count=delivery.count,
                average_delivery_time_seconds=delivery.average_seconds,
                gross_sales_inr=delivery.revenue if prices else None,
            )
            for index, (start, delivery) in enumerate(zip(starts, activity, strict=True))
        ],
        stores=[
            SimulationStoreMetrics(
                store_id=store.id,
                name=store.name,
                active_order_count=active_by_store[store.id],
                delivered_order_count=delivery.count,
                on_time_delivery_percent=delivery.on_time_percent,
                average_delivery_time_seconds=delivery.average_seconds,
                gross_sales_inr=delivery.revenue if prices else None,
                current_load=store.current_load,
                load_capacity=store.load_capacity,
                stock_out_sku_count=stock_out_counts.get(store.id, 0),
                reassigned_in_count=reassigned_in[store.id],
                reassigned_out_count=reassigned_out[store.id],
                rider_overload_count=overloads[store.id],
            )
            for store in store_rows
            for delivery in (store_deliveries[store.id],)
        ],
    )
