from concurrent.futures import ThreadPoolExecutor, TimeoutError
from threading import Event

import pytest
from sqlalchemy import Engine, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.domain.enums import StoreStatus
from app.models import InventoryItem, Store
from app.services.inventory import InsufficientStock, reserve_stock


@pytest.fixture
def stocked_store(db_engine: Engine):
    with Session(db_engine) as session, session.begin():
        store = Store(
            store_code="TX-STORE",
            name="Transaction store",
            latitude=12.97,
            longitude=77.59,
            status=StoreStatus.OPEN,
            load_capacity=10,
            is_simulated=True,
        )
        session.add(store)
        session.flush()
        session.add(InventoryItem(store_id=store.id, sku_id="SKU-1", available_quantity=5))
        return store.id


def test_concurrent_reservations_cannot_oversell(db_engine, stocked_store) -> None:
    holding_lock = Event()
    competing = Event()
    release = Event()

    def first_order():
        with Session(db_engine) as session, session.begin():
            reserve_stock(session, stocked_store, {"SKU-1": 4})
            holding_lock.set()
            assert release.wait(5)

    def second_order():
        assert holding_lock.wait(5)
        with pytest.raises(InsufficientStock), Session(db_engine) as session, session.begin():
            competing.set()
            reserve_stock(session, stocked_store, {"SKU-1": 4})

    with ThreadPoolExecutor(max_workers=2) as workers:
        first = workers.submit(first_order)
        second = workers.submit(second_order)
        try:
            assert competing.wait(5)
            with pytest.raises(TimeoutError):
                second.result(timeout=0.25)
        finally:
            release.set()
        first.result(timeout=5)
        second.result(timeout=5)

    with Session(db_engine) as session:
        item = session.scalars(select(InventoryItem)).one()
        assert item.available_quantity - item.reserved_quantity == 1


def test_multi_sku_failure_leaves_other_stock_unchanged(db_engine, stocked_store) -> None:
    with Session(db_engine) as session, session.begin():
        with pytest.raises(InsufficientStock):
            reserve_stock(session, stocked_store, {"SKU-1": 2, "SKU-MISSING": 1})

    with Session(db_engine) as session:
        assert session.scalars(select(InventoryItem)).one().reserved_quantity == 0


def test_database_guards_unique_skus_and_quantity_invariant(db_engine, stocked_store) -> None:
    with pytest.raises(IntegrityError), Session(db_engine) as session, session.begin():
        session.add(InventoryItem(store_id=stocked_store, sku_id="SKU-1", available_quantity=2))
    with pytest.raises(IntegrityError), Session(db_engine) as session, session.begin():
        session.scalars(select(InventoryItem)).one().reserved_quantity = 6
