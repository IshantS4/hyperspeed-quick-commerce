from app.domain.enums import OrderStatus

NEXT_STATUS = {
    OrderStatus.PLACED: OrderStatus.ACCEPTED,
    OrderStatus.ACCEPTED: OrderStatus.PICKING,
    OrderStatus.PICKING: OrderStatus.READY_FOR_DISPATCH,
    OrderStatus.READY_FOR_DISPATCH: OrderStatus.ASSIGNED,
    OrderStatus.ASSIGNED: OrderStatus.PICKED_UP,
    OrderStatus.PICKED_UP: OrderStatus.OUT_FOR_DELIVERY,
    OrderStatus.OUT_FOR_DELIVERY: OrderStatus.DELIVERED,
}
ACTIVE_STATUSES = tuple(NEXT_STATUS)


class InvalidOrderTransition(ValueError):
    pass


def validate_order_transition(current: OrderStatus, target: OrderStatus) -> None:
    if NEXT_STATUS.get(current) == target:
        return
    if current in NEXT_STATUS and target == OrderStatus.CANCELLED:
        return
    raise InvalidOrderTransition(f"Order cannot transition from {current} to {target}.")
