from collections.abc import Iterable
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import InventoryItem


def lock_inventory(
    session: Session, store_id: UUID, sku_ids: Iterable[str]
) -> dict[str, InventoryItem]:
    statement = (
        select(InventoryItem)
        .where(InventoryItem.store_id == store_id, InventoryItem.sku_id.in_(sku_ids))
        .order_by(InventoryItem.sku_id)
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    return {item.sku_id: item for item in session.scalars(statement)}
