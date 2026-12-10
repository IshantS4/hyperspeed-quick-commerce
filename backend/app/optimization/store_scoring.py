from collections.abc import Mapping
from datetime import datetime

from app.domain.enums import StoreStatus
from app.integrations.routing import RoutingProvider
from app.models import Order, Store
from app.schemas.common import Coordinate, DecisionReason
from app.schemas.dispatch import StoreScore

from .config import OptimizationConfig


def stock_coverage_ratio(order: Order, available_to_promise: Mapping[str, int]) -> float:
    total = sum(item.quantity for item in order.items)
    covered = sum(
        min(item.quantity, available_to_promise.get(item.sku_id, 0)) for item in order.items
    )
    return covered / total if total else 0.0


def store_rejections(store: Store, coverage: float, current_load: int) -> list[DecisionReason]:
    rejected = []
    if store.status != StoreStatus.OPEN:
        rejected.append(DecisionReason(code="STORE_NOT_OPEN", message="Store is not open."))
    if current_load >= store.load_capacity:
        rejected.append(
            DecisionReason(code="STORE_LOAD_LIMIT", message="Store has reached its order capacity.")
        )
    if coverage < 1:
        rejected.append(
            DecisionReason(
                code="INSUFFICIENT_STOCK",
                message="Store cannot fulfill every requested SKU.",
                value=100 * coverage,
            )
        )
    return rejected


def score_store(
    store: Store,
    order: Order,
    available_to_promise: Mapping[str, int],
    current_load: int,
    routing: RoutingProvider,
    now: datetime,
    config: OptimizationConfig,
    *,
    picking_seconds: float,
) -> StoreScore:
    coverage = stock_coverage_ratio(order, available_to_promise)
    load = current_load / store.load_capacity
    rejected = store_rejections(store, coverage, current_load)
    travel, distance, risk, score = 0.0, 0.0, 0.0, 1.0
    reasons = []
    if not rejected:
        leg = routing.route(
            Coordinate.model_validate(store.location),
            Coordinate.model_validate(order.customer_location),
        )
        travel, distance = leg.duration_seconds, leg.distance_meters
        remaining = (order.sla_deadline_at - now).total_seconds()
        risk = config.normalize(
            picking_seconds + travel + config.settings.dispatch_dropoff_service_seconds, remaining
        )
        score = config.store_cost(
            config.normalize(travel, config.settings.order_sla_seconds), load, risk, coverage
        )
        reasons = [
            DecisionReason(
                code="FULL_SKU_COVERAGE", message="All requested SKUs are available.", value=100
            ),
            DecisionReason(code="STORE_COST", message="Normalized store cost.", value=score),
            DecisionReason(
                code="STORE_TRAVEL_TIME",
                message=f"Travel time via {leg.routing_mode}.",
                value=travel,
            ),
            DecisionReason(
                code="STORE_LOAD_RATIO", message="Store load percent.", value=100 * load
            ),
        ]
    return StoreScore(
        store_id=store.id,
        is_eligible=not rejected,
        score=score,
        estimated_travel_time_seconds=travel,
        estimated_distance_meters=distance,
        stock_coverage_percent=100 * coverage,
        load_ratio_percent=100 * min(1, load),
        sla_risk_score=risk,
        rejection_reasons=rejected,
        decision_reasons=reasons,
    )
