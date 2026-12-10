from datetime import UTC, datetime, timedelta
from itertools import pairwise

import pytest

from app.core.config import Settings
from app.domain.eligibility import rider_is_eligible
from app.domain.enums import OrderStatus, RiderStatus
from app.domain.state_machine import InvalidOrderTransition, validate_order_transition
from app.models import Rider

LIFECYCLE = (
    OrderStatus.PLACED,
    OrderStatus.ACCEPTED,
    OrderStatus.PICKING,
    OrderStatus.READY_FOR_DISPATCH,
    OrderStatus.ASSIGNED,
    OrderStatus.PICKED_UP,
    OrderStatus.OUT_FOR_DELIVERY,
    OrderStatus.DELIVERED,
)
ALLOWED = set(pairwise(LIFECYCLE)) | {(state, OrderStatus.CANCELLED) for state in LIFECYCLE[:-1]}
NOW = datetime(2026, 12, 10, 12, tzinfo=UTC)


@pytest.mark.parametrize("current", list(OrderStatus))
@pytest.mark.parametrize("target", list(OrderStatus))
def test_only_documented_order_transitions(current: OrderStatus, target: OrderStatus) -> None:
    if (current, target) in ALLOWED:
        validate_order_transition(current, target)
    else:
        with pytest.raises(InvalidOrderTransition):
            validate_order_transition(current, target)


@pytest.mark.parametrize(
    "override",
    [
        {"status": RiderStatus.OFFLINE},
        {"status": RiderStatus.ON_BREAK},
        {"status": RiderStatus.ON_DELIVERY},
        {"break_due_at": None},
        {"break_due_at": NOW},
        {"break_due_at": NOW + timedelta(seconds=59)},
        {"on_shift_since": None},
        {"on_shift_since": NOW + timedelta(seconds=1)},
        {"current_order_count": 3},
        {"workload_seconds_today": 28800},
        {"workload_seconds_today": 28741},
    ],
)
def test_rider_hard_eligibility(override: dict) -> None:
    values = {
        "status": RiderStatus.AVAILABLE,
        "on_shift_since": NOW - timedelta(hours=1),
        "break_due_at": NOW + timedelta(hours=1),
        "current_order_count": 0,
        "max_order_capacity": 3,
        "workload_seconds_today": 3600,
    }
    settings = Settings.model_construct()
    assert rider_is_eligible(Rider(**values), NOW, settings, expected_work_seconds=60)
    assert not rider_is_eligible(
        Rider(**(values | override)), NOW, settings, expected_work_seconds=60
    )
