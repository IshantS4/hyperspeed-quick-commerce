from typing import Literal
from uuid import UUID

from pydantic import NonNegativeFloat, NonNegativeInt

from app.schemas.common import ContractModel, Coordinate, Percent, UtcTimestamp
from app.schemas.simulation import MatchedDeliveryComparison

ArenaWinner = Literal["hyperspeed", "baseline", "tie"]
ArenaEventKind = Literal["stockout", "fleet", "capacity", "reroute", "batch"]


class ArenaPolicyMetrics(ContractModel):
    orders_received: NonNegativeInt
    deliveries: NonNegativeInt
    on_time_deliveries: NonNegativeInt
    unfulfilled_orders: NonNegativeInt
    on_time_percent_of_demand: Percent
    rider_dispatches: NonNegativeInt
    orders_in_batches: NonNegativeInt
    drops_per_dispatch: NonNegativeFloat | None
    allocation_wait_p90_seconds: NonNegativeFloat | None
    road_km_per_delivery: NonNegativeFloat | None
    operating_cost_per_delivery_inr: NonNegativeFloat | None
    gross_sales_inr: NonNegativeInt
    peak_waiting_orders: NonNegativeInt
    stockout_recovered_deliveries: NonNegativeInt
    capacity_diverted_deliveries: NonNegativeInt


class ArenaLocation(ContractModel):
    id: UUID
    name: str
    location: Coordinate


class ArenaRoadLeg(ContractModel):
    rider_id: UUID
    starts_at_seconds: NonNegativeFloat
    ends_at_seconds: NonNegativeFloat
    geometry: list[Coordinate]
    shared_trip: bool


class ArenaFrame(ContractModel):
    elapsed_seconds: NonNegativeInt
    on_time_deliveries: NonNegativeInt
    delivered_orders: NonNegativeInt
    waiting_orders: NonNegativeInt
    busy_riders: NonNegativeInt
    available_riders: NonNegativeInt
    gross_sales_inr: NonNegativeInt
    active_order_ids: list[UUID]
    unavailable_rider_ids: list[UUID]
    stockout_store_ids: list[UUID]


class ArenaEvent(ContractModel):
    elapsed_seconds: NonNegativeFloat
    kind: ArenaEventKind
    message: str


class ArenaPolicyReplay(ContractModel):
    frames: list[ArenaFrame]
    legs: list[ArenaRoadLeg]
    events: list[ArenaEvent]


class ArenaReplay(ContractModel):
    roads: list[tuple[Coordinate, Coordinate]]
    stores: list[ArenaLocation]
    riders: list[ArenaLocation]
    orders: list[ArenaLocation]
    baseline: ArenaPolicyReplay
    hyperspeed: ArenaPolicyReplay


class ArenaMatchup(ContractModel):
    title: str
    workload: str
    seed: NonNegativeInt
    store_count: NonNegativeInt
    rider_count: NonNegativeInt
    duration_seconds: NonNegativeInt
    sla_seconds: NonNegativeInt
    baseline: ArenaPolicyMetrics
    hyperspeed: ArenaPolicyMetrics
    matched_deliveries: MatchedDeliveryComparison
    winner: ArenaWinner
    observations: list[str]
    replay: ArenaReplay


class ArenaSummary(ContractModel):
    hyperspeed_wins: NonNegativeInt
    baseline_wins: NonNegativeInt
    ties: NonNegativeInt
    baseline_on_time: NonNegativeInt
    hyperspeed_on_time: NonNegativeInt
    total_demand: NonNegativeInt
    baseline_batched_orders: NonNegativeInt
    hyperspeed_batched_orders: NonNegativeInt


class ArenaReport(ContractModel):
    completed_at: UtcTimestamp
    matchups: list[ArenaMatchup]
    summary: ArenaSummary
