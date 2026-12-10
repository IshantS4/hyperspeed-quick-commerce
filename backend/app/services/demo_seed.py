from datetime import datetime, timedelta
from random import Random
from uuid import NAMESPACE_URL, UUID, uuid5

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.config import DEFAULT_RIDER_COUNT, DEFAULT_SKU_COUNT, DEFAULT_STORE_COUNT, Settings
from app.domain.enums import OperationEvent, OrderPriority, OrderStatus, RiderStatus, StoreStatus
from app.models import InventoryItem, Order, OrderItem, Rider, RiderLocation, Store
from app.models.base import utc_now
from app.realtime.events import operation, queue_operation_events

BENGALURU_ZONES = (
    ("Indiranagar", 12.9784, 77.6408),
    ("Koramangala", 12.9352, 77.6245),
    ("Jayanagar", 12.9250, 77.5938),
)
DEMO_ACTIVE_ORDER_COUNT = 18
DEMO_COORDINATE_SPREAD_DEGREES = 0.012
DEMO_STOCK_MIN = 24
DEMO_STOCK_MAX = 100
DEMO_ORDER_ITEMS_MAX = 3
DEMO_ITEM_QUANTITY_MAX = 3
NAMED_SKUS = ("SKU-MILK-1L", "SKU-BREAD-01", "SKU-RICE-1KG", "SKU-EGGS-6")


def demo_id(key: str) -> UUID:
    return uuid5(NAMESPACE_URL, f"hyperspeed:bengaluru-demo:{key}")


def random_for(settings: Settings, key: str) -> Random:
    return Random(f"{settings.simulation_default_random_seed}:{key}")


def near_store(random: Random, store: Store) -> tuple[float, float]:
    spread = DEMO_COORDINATE_SPREAD_DEGREES
    return (
        round(store.latitude + random.uniform(-spread, spread), 6),
        round(store.longitude + random.uniform(-spread, spread), 6),
    )


def demo_skus(settings: Settings) -> list[str]:
    count = max(settings.simulation_default_sku_count, DEFAULT_SKU_COUNT)
    return [
        *NAMED_SKUS,
        *(f"SKU-DEMO-{index:03d}" for index in range(len(NAMED_SKUS) + 1, count + 1)),
    ]


def seed_stores(
    session: Session, settings: Settings, skus: list[str], anchor: datetime
) -> list[Store]:
    stores = []
    for index in range(max(settings.simulation_default_store_count, DEFAULT_STORE_COUNT)):
        key = f"store:{index}"
        store_id = demo_id(key)
        store = session.get(Store, store_id)
        if store is None:
            zone, latitude, longitude = BENGALURU_ZONES[index % len(BENGALURU_ZONES)]
            store = Store(
                id=store_id,
                store_code=f"DEMO-STORE-{index + 1:03d}",
                name=f"{zone} Dark Store {index // len(BENGALURU_ZONES) + 1}",
                latitude=latitude,
                longitude=longitude,
                status=StoreStatus.OPEN,
                load_capacity=settings.default_store_load_capacity,
                created_at=anchor,
                updated_at=anchor,
                is_simulated=True,
            )
            session.add(store)
            session.flush()
        existing_skus = set(
            session.scalars(select(InventoryItem.sku_id).where(InventoryItem.store_id == store.id))
        )
        for sku in skus:
            if sku not in existing_skus:
                stock = random_for(settings, f"{key}:{sku}").randint(DEMO_STOCK_MIN, DEMO_STOCK_MAX)
                session.add(
                    InventoryItem(
                        id=demo_id(f"{key}:{sku}"),
                        store_id=store.id,
                        sku_id=sku,
                        available_quantity=stock,
                        updated_at=anchor,
                    )
                )
        stores.append(store)
    session.flush()
    return stores


def seed_riders(session: Session, settings: Settings, stores: list[Store], anchor: datetime) -> int:
    count = max(settings.simulation_default_rider_count, DEFAULT_RIDER_COUNT)
    messages = []
    for index in range(count):
        key = f"rider:{index}"
        rider_id = demo_id(key)
        if session.get(Rider, rider_id) is not None:
            continue
        random = random_for(settings, key)
        latitude, longitude = near_store(random, stores[index % len(stores)])
        heading = round(random.uniform(0, 360), 1)
        status = {
            0: RiderStatus.OFFLINE,
            1: RiderStatus.ON_BREAK,
        }.get(index % 10, RiderStatus.AVAILABLE)
        shift_seconds = random.randrange(
            min(settings.rider_max_work_before_break_seconds, settings.rider_max_workload_seconds)
        )
        shift_start = anchor - timedelta(seconds=shift_seconds)
        session.add(
            Rider(
                id=rider_id,
                rider_code=f"DEMO-RIDER-{index + 1:03d}",
                name=f"Demo Rider {index + 1:02d}",
                status=status,
                latitude=latitude,
                longitude=longitude,
                heading_degrees=heading,
                max_order_capacity=settings.default_rider_max_order_capacity,
                on_shift_since=None if status == RiderStatus.OFFLINE else shift_start,
                break_due_at=(
                    None
                    if status == RiderStatus.OFFLINE
                    else shift_start
                    + timedelta(seconds=settings.rider_max_work_before_break_seconds)
                ),
                workload_seconds_today=shift_seconds if status != RiderStatus.OFFLINE else 0,
                is_simulated=True,
            )
        )
        session.flush()
        session.add(
            RiderLocation(
                id=demo_id(f"{key}:initial-location"),
                rider_id=rider_id,
                latitude=latitude,
                longitude=longitude,
                heading_degrees=heading,
                recorded_at=anchor,
            )
        )
        messages.extend(
            (
                operation(
                    OperationEvent.RIDER_LOCATION_UPDATED,
                    rider_id=rider_id,
                    location={"latitude": latitude, "longitude": longitude},
                    heading_degrees=heading,
                    recorded_at=anchor,
                ),
                operation(OperationEvent.RIDER_STATUS_UPDATED, rider_id=rider_id, status=status),
            )
        )
    queue_operation_events(session, messages)
    return count


def seed_orders(
    session: Session, settings: Settings, stores: list[Store], skus: list[str], anchor: datetime
) -> None:
    for index in range(DEMO_ACTIVE_ORDER_COUNT):
        key = f"order:{index}"
        order_id = demo_id(key)
        if session.get(Order, order_id) is not None:
            continue
        random = random_for(settings, key)
        store = stores[index % len(stores)]
        zone, _, _ = BENGALURU_ZONES[index % len(stores) % len(BENGALURU_ZONES)]
        latitude, longitude = near_store(random, store)
        placed_at = anchor - timedelta(seconds=random.randrange(settings.order_sla_seconds))
        session.add(
            Order(
                id=order_id,
                order_code=f"DEMO-ORD-{index + 1:04d}",
                status=OrderStatus.PLACED,
                priority=random.choice(list(OrderPriority)),
                latitude=latitude,
                longitude=longitude,
                delivery_address_label=zone,
                placed_at=placed_at,
                sla_deadline_at=placed_at + timedelta(seconds=settings.order_sla_seconds),
                is_simulated=True,
                items=[
                    OrderItem(sku_id=sku, quantity=random.randint(1, DEMO_ITEM_QUANTITY_MAX))
                    for sku in random.sample(skus, random.randint(1, DEMO_ORDER_ITEMS_MAX))
                ],
            )
        )
        session.flush()


def seed_demo(
    session: Session, settings: Settings, *, anchor: datetime | None = None
) -> dict[str, int]:
    # Serialize seed runs so a rerun never replaces operational data.
    session.execute(select(func.pg_advisory_xact_lock(func.hashtext("hyperspeed-bengaluru-demo"))))
    anchor = anchor or utc_now()
    skus = demo_skus(settings)
    stores = seed_stores(session, settings, skus, anchor)
    rider_count = seed_riders(session, settings, stores, anchor)
    seed_orders(session, settings, stores, skus, anchor)
    return {
        "random_seed": settings.simulation_default_random_seed,
        "stores": len(stores),
        "skus": len(skus),
        "riders": rider_count,
        "demo_order_records": DEMO_ACTIVE_ORDER_COUNT,
    }
