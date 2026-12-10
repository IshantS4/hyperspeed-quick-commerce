from collections.abc import Iterable
from dataclasses import dataclass
from datetime import datetime
from math import floor
from statistics import fmean
from uuid import UUID

from app.models import Order
from app.schemas.simulation import (
    KpiSnapshot,
    MatchedDeliveryComparison,
    MatchedDeliveryMetrics,
    OptimizationConfigSnapshot,
)


@dataclass(frozen=True)
class DecisionLatency:
    elapsed_seconds: float
    order_count: int


@dataclass(frozen=True)
class DeliveredOutcome:
    delivery_time_seconds: float
    within_sla: bool
    eta_error_seconds: float | None


def delivered_outcomes(
    orders: Iterable[Order], first_etas: dict[UUID, datetime]
) -> dict[str, DeliveredOutcome]:
    outcomes = {}
    for order in orders:
        delivered_at = order.delivered_at
        if delivered_at is not None:
            prediction = first_etas.get(order.id)
            outcomes[str(order.id)] = DeliveredOutcome(
                (delivered_at - order.placed_at).total_seconds(),
                delivered_at <= order.sla_deadline_at,
                abs((prediction - delivered_at).total_seconds())
                if prediction is not None
                else None,
            )
    return outcomes


def matched_delivery_comparison(
    before: dict[str, DeliveredOutcome], after: dict[str, DeliveredOutcome]
) -> MatchedDeliveryComparison:
    common = sorted(before.keys() & after.keys())
    with_eta = [
        key
        for key in common
        if before[key].eta_error_seconds is not None and after[key].eta_error_seconds is not None
    ]

    def metrics(outcomes: dict[str, DeliveredOutcome]) -> MatchedDeliveryMetrics:
        return MatchedDeliveryMetrics(
            average_delivery_time_minutes=fmean(
                outcomes[key].delivery_time_seconds for key in common
            )
            / 60
            if common
            else None,
            on_time_delivery_percent=100 * fmean(outcomes[key].within_sla for key in common)
            if common
            else None,
            eta_mae_minutes=fmean(outcomes[key].eta_error_seconds for key in with_eta) / 60
            if with_eta
            else None,
        )

    baseline, optimized = metrics(before), metrics(after)
    return MatchedDeliveryComparison(
        delivered_order_count=len(common),
        eta_order_count=len(with_eta),
        baseline=baseline,
        optimized=optimized,
        delta_percent=percentage_deltas(baseline, optimized),
    )


def latency_summary(samples: Iterable[float]) -> dict[str, float | None]:
    ordered = sorted(samples)
    if not ordered:
        return {"p50": None, "p95": None, "max": None}

    def percentile(fraction: float) -> float:
        rank = (len(ordered) - 1) * fraction
        lower = floor(rank)
        return ordered[lower] + (ordered[min(lower + 1, len(ordered) - 1)] - ordered[lower]) * (
            rank - lower
        )

    return {"p50": percentile(0.50), "p95": percentile(0.95), "max": ordered[-1]}


def calculate_kpis(
    *,
    at: datetime,
    orders: Iterable[Order],
    first_etas: dict[UUID, datetime],
    completed_distance_meters: float,
    traversed_distance_meters: float,
    working_seconds: float,
    available_seconds: float,
    latencies: list[DecisionLatency],
    config: OptimizationConfigSnapshot,
) -> KpiSnapshot:
    cohort = list(orders)
    completed = delivered_outcomes(cohort, first_etas)
    undelivered = [order for order in cohort if order.delivered_at is None]
    outstanding = sum(order.sla_deadline_at < at for order in undelivered)
    late = sum(not outcome.within_sla for outcome in completed.values())
    errors = [
        outcome.eta_error_seconds
        for outcome in completed.values()
        if outcome.eta_error_seconds is not None
    ]
    count = len(completed)
    total = sum(sample.elapsed_seconds for sample in latencies)
    evaluated = sum(sample.order_count for sample in latencies)
    batch = latency_summary(sample.elapsed_seconds for sample in latencies)
    normalized = latency_summary(
        sample.elapsed_seconds / sample.order_count for sample in latencies
    )
    cost = (
        traversed_distance_meters / 1000 * config.simulation_distance_cost_inr_per_km
        + working_seconds / 3600 * config.simulation_rider_cost_inr_per_hour
    )
    return KpiSnapshot(
        recorded_at=at,
        delivered_order_count=count,
        delayed_order_count=late,
        undelivered_order_count=len(undelivered),
        outstanding_sla_breach_order_count=outstanding,
        average_delivery_time_seconds=fmean(
            outcome.delivery_time_seconds for outcome in completed.values()
        )
        if count
        else None,
        on_time_delivery_percent=100 * (count - late) / count if count else None,
        total_distance_meters=completed_distance_meters,
        cost_per_order_inr=cost / count if count else None,
        orders_per_rider_hour=count / (available_seconds / 3600) if available_seconds else None,
        rider_utilization_percent=100 * working_seconds / available_seconds
        if available_seconds
        else None,
        eta_mae_seconds=fmean(errors) if errors else None,
        decision_latency_p50_seconds=batch["p50"],
        decision_latency_p95_seconds=batch["p95"],
        decision_latency_max_seconds=batch["max"],
        decision_latency_total_seconds=total if latencies else None,
        decision_latency_per_order_p50_seconds=normalized["p50"],
        decision_latency_per_order_p95_seconds=normalized["p95"],
        decision_latency_per_order_max_seconds=normalized["max"],
        decision_latency_per_order_seconds=total / evaluated if evaluated else None,
    )


def percentage_deltas(
    baseline: KpiSnapshot | MatchedDeliveryMetrics, optimized: KpiSnapshot | MatchedDeliveryMetrics
) -> dict[str, float | None]:
    before = baseline.model_dump(exclude={"recorded_at"})
    after = optimized.model_dump(exclude={"recorded_at"})
    return {
        key: (after[key] - value) / value * 100 if value and after[key] is not None else None
        for key, value in before.items()
    }
