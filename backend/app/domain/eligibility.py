from datetime import datetime, timedelta

from app.core.config import Settings
from app.domain.enums import RiderStatus, StoreStatus
from app.models.fleet import Rider, Store


def store_is_eligible(store: Store) -> bool:
    return store.status == StoreStatus.OPEN and store.current_load < store.load_capacity


def rider_is_eligible(
    rider: Rider,
    now: datetime,
    settings: Settings,
    *,
    order_count: int = 1,
    expected_work_seconds: int = 0,
) -> bool:
    if order_count <= 0 or expected_work_seconds < 0:
        raise ValueError("Eligibility requires a positive order count and nonnegative work time")
    if (
        rider.status != RiderStatus.AVAILABLE
        or rider.on_shift_since is None
        or rider.on_shift_since > now
        or rider.break_due_at is None
    ):
        return False

    projected_end = now + timedelta(seconds=expected_work_seconds)
    shift_end = rider.on_shift_since + timedelta(seconds=settings.rider_max_shift_seconds)
    current_workload = rider.workload_seconds_today
    return (
        now < rider.break_due_at
        and projected_end <= rider.break_due_at
        and now < shift_end
        and projected_end <= shift_end
        and current_workload < settings.rider_max_workload_seconds
        and current_workload + expected_work_seconds <= settings.rider_max_workload_seconds
        and rider.current_order_count + order_count <= rider.max_order_capacity
    )
