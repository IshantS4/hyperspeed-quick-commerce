from collections.abc import Callable
from datetime import datetime
from uuid import UUID, uuid5

from app.domain.enums import RiderStatus
from app.models import Order, Rider, Store
from app.optimization.batching import BatchTask
from app.optimization.geo_utils import distance_meters
from app.optimization.rider_matching import RiderOption, rider_option
from app.optimization.route_planner import estimate_trip, picking_time
from app.optimization.store_scoring import score_store, stock_coverage_ratio, store_rejections
from app.schemas.common import Coordinate
from app.schemas.simulation import (
    DispatchAlertReason,
    SimulationDispatchAlert,
    SimulationStockShortfall,
)
from app.services.dispatch_persistence import stock_for
from app.services.dispatch_service import CandidateRiders, CandidateStore, DispatchCycle

from .simulation_2_catalog import PRODUCT_NAMES

BLOCK_REASONS: dict[str, DispatchAlertReason] = {
    "INSUFFICIENT_STOCK": "insufficient_stock",
    "STORE_LOAD_LIMIT": "store_capacity",
}
REASON_TEXT = {
    "insufficient_stock": "could not supply",
    "store_capacity": "had reached its order capacity",
    "rider_capacity": "had no rider available to take the order",
    "store_unavailable": "could not fulfill the order under the current constraints",
}


class OverflowDispatch:
    def __init__(self, run_id: UUID, stores: list[UUID], riders: list[Rider]) -> None:
        self.run_id = run_id
        self.fleets: dict[UUID, list[Rider]] = {store_id: [] for store_id in stores}
        for index, rider in enumerate(riders):
            self.fleets[stores[index % len(stores)]].append(rider)
        self.alerts: list[SimulationDispatchAlert] = []
        self.overloaded: set[UUID] = set()

    def dispatch(
        self,
        cycle: DispatchCycle,
        commit: Callable[
            [RiderOption, dict[UUID, CandidateStore], CandidateRiders], tuple[bool, bool]
        ],
    ) -> None:
        self.overloaded = {store_id for store_id in self.overloaded if self.saturated(store_id)}
        for order in sorted(cycle.snapshot.orders, key=lambda row: (row.placed_at, row.id)):
            location = Coordinate.model_validate(order.customer_location)
            stores = sorted(
                cycle.snapshot.stores.values(),
                key=lambda store: (
                    distance_meters(location, Coordinate.model_validate(store.location)),
                    store.id,
                ),
            )
            preferred = stores[0]
            preferred_reason: DispatchAlertReason = "store_unavailable"
            preferred_detail = ""
            shortfalls: list[SimulationStockShortfall] = []
            if self.saturated(preferred.id):
                self.alert_overload(preferred, cycle.now)
            for store in stores:
                stock = stock_for(cycle.snapshot, store, held=False)
                coverage = stock_coverage_ratio(order, stock)
                rejected = store_rejections(store, coverage, store.current_load)
                if rejected:
                    if store.id == preferred.id:
                        code = rejected[0].code
                        if code == "STORE_LOAD_LIMIT" and coverage < 1:
                            code = "INSUFFICIENT_STOCK"
                        preferred_reason = BLOCK_REASONS.get(code, "store_unavailable")
                        if preferred_reason == "insufficient_stock":
                            shortfalls = [
                                SimulationStockShortfall(
                                    sku_id=item.sku_id,
                                    product_name=PRODUCT_NAMES.get(item.sku_id, item.sku_id),
                                    requested_quantity=item.quantity,
                                    available_quantity=stock.get(item.sku_id, 0),
                                    is_carried=item.sku_id in stock,
                                )
                                for item in order.items
                                if stock.get(item.sku_id, 0) < item.quantity
                            ]
                            preferred_detail = " " + ", ".join(
                                item.product_name for item in shortfalls
                            )
                        elif preferred_reason == "store_capacity":
                            preferred_detail = f" ({store.current_load} of {store.load_capacity})"
                    continue
                fleet = self.fleets[store.id]
                available = [
                    rider
                    for rider in fleet
                    if rider.id in cycle.snapshot.riders and rider.status == RiderStatus.AVAILABLE
                ]
                if not available:
                    if store.id == preferred.id:
                        preferred_reason = "rider_capacity"
                    continue
                task = BatchTask(
                    store, estimate_trip(store, (order,), None, cycle.routing, cycle.config)
                )
                options = [
                    option
                    for rider in available
                    if isinstance(
                        option := rider_option(task, rider, cycle.routing, cycle.config, cycle.now),
                        RiderOption,
                    )
                ]
                if not options:
                    continue
                score = score_store(
                    store,
                    order,
                    stock,
                    store.current_load,
                    cycle.routing,
                    cycle.now,
                    cycle.config,
                    picking_seconds=picking_time((order,), cycle.config),
                )
                selected = {order.id: CandidateStore(store, score, 0)}
                for option in sorted(options, key=lambda item: (item.cost, item.rider.id)):
                    accepted, _ = commit(option, selected, CandidateRiders(options, {}, 0))
                    if accepted:
                        break
                else:
                    continue
                if store.id != preferred.id:
                    self.alerts.append(
                        SimulationDispatchAlert(
                            id=uuid5(self.run_id, f"overflow/order/{order.id}"),
                            kind="order_reassigned",
                            reason=preferred_reason,
                            store_id=preferred.id,
                            store_name=preferred.name,
                            order_id=order.id,
                            order_code=order.order_code,
                            assigned_store_id=store.id,
                            assigned_store_name=store.name,
                            stock_shortfalls=shortfalls,
                            occurred_at=cycle.now,
                            message=(
                                f"Order {order.order_code} was assigned to {store.name} because "
                                f"{preferred.name} {REASON_TEXT[preferred_reason]}"
                                f"{preferred_detail}."
                            ),
                        )
                    )
                break

    def alert_stockout(
        self,
        store: Store,
        sku_id: str,
        now: datetime,
        trigger_id: UUID,
        order: Order | None = None,
    ) -> None:
        product = PRODUCT_NAMES.get(sku_id, sku_id)
        self.alerts.append(
            SimulationDispatchAlert(
                id=uuid5(self.run_id, f"stock-out/{store.id}/{sku_id}/{trigger_id}"),
                kind="stock_out",
                reason="insufficient_stock",
                store_id=store.id,
                store_name=store.name,
                sku_id=sku_id,
                product_name=product,
                order_id=order.id if order else None,
                order_code=order.order_code if order else None,
                occurred_at=now,
                message=(
                    f"{product} is out of stock at {store.name}. "
                    "New orders can be assigned to a store with available stock."
                ),
            )
        )

    def saturated(self, store_id: UUID) -> bool:
        fleet = self.fleets[store_id]
        return bool(fleet) and all(
            rider.current_order_count >= rider.max_order_capacity for rider in fleet
        )

    def alert_overload(self, store: Store, now: datetime) -> None:
        if store.id in self.overloaded:
            return
        self.overloaded.add(store.id)
        fleet = self.fleets[store.id]
        self.alerts.append(
            SimulationDispatchAlert(
                id=uuid5(self.run_id, f"overflow/store/{store.id}/{now.isoformat()}"),
                kind="rider_overload",
                reason="rider_capacity",
                store_id=store.id,
                store_name=store.name,
                riders_at_capacity=[rider.name for rider in fleet],
                occurred_at=now,
                message=(
                    f"{store.name} is experiencing rider overload. "
                    f"All {len(fleet)} riders are at capacity. "
                    "New orders will go to another dark store when it has the stock and capacity."
                ),
            )
        )
