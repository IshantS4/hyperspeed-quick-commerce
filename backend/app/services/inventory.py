from collections.abc import Mapping
from uuid import UUID

from sqlalchemy.orm import Session

from app.repositories.inventory import lock_inventory


class InsufficientStock(ValueError):
    pass


def reserve_stock(session: Session, store_id: UUID, quantities: Mapping[str, int]) -> None:
    """Hold the selected store's stock rows until the caller commits or rolls back."""
    if not quantities or any(quantity <= 0 for quantity in quantities.values()):
        raise ValueError("Reservations require at least one SKU with positive quantity")
    rows = lock_inventory(session, store_id, quantities)
    for sku_id, quantity in quantities.items():
        row = rows.get(sku_id)
        if row is None or row.available_quantity - row.reserved_quantity < quantity:
            raise InsufficientStock(f"Insufficient available stock for {sku_id}.")

    for sku_id, quantity in quantities.items():
        rows[sku_id].reserved_quantity += quantity


def settle_reservation(
    session: Session, store_id: UUID, quantities: Mapping[str, int], *, consume: bool
) -> None:
    """End a reservation after pickup or cancellation within the order transaction."""
    rows = lock_inventory(session, store_id, quantities)
    for sku_id, quantity in quantities.items():
        row = rows.get(sku_id)
        if row is None or row.reserved_quantity < quantity:
            raise ValueError(f"Active reservation is missing for {sku_id}.")
    for sku_id, quantity in quantities.items():
        row = rows[sku_id]
        row.reserved_quantity -= quantity
        if consume:
            row.available_quantity -= quantity
