from dataclasses import dataclass
from uuid import UUID

from app.models import Rider
from app.schemas.common import Coordinate
from app.schemas.simulation import SimulationDispatch

from .planning import SimulationRouting


@dataclass(frozen=True)
class TripStop:
    location: Coordinate
    order_id: UUID | None


@dataclass
class Trip:
    rider: Rider
    dispatch: SimulationDispatch
    stops: list[TripStop]
    started: float
    index: int = 0
    moving: bool = False
    last_update: float = 0
    remaining_seconds: float = 0
    remaining_meters: float = 0
    multiplier: float = 1
    generation: int = 0
    distance_since_delivery: float = 0
    leg_origin: Coordinate | None = None
    leg_duration_seconds: float = 0

    @property
    def stop(self) -> TripStop:
        return self.stops[self.index]

    @property
    def location(self) -> Coordinate:
        return Coordinate.model_validate(self.rider.current_location)

    def begin_travel(self, now: float, routing: SimulationRouting) -> None:
        self.moving = True
        self.last_update = now
        leg = routing.dry_route(self.location, self.stop.location)
        self.leg_origin = self.location
        self.remaining_seconds = leg.duration_seconds
        self.leg_duration_seconds = leg.duration_seconds
        self.remaining_meters = leg.distance_meters
        self.multiplier = routing.multiplier(self.location, self.stop.location)

    def consume(self, now: float) -> float:
        elapsed = min(self.remaining_seconds, (now - self.last_update) / self.multiplier)
        distance = (
            self.remaining_meters * elapsed / self.remaining_seconds
            if self.remaining_seconds
            else 0
        )
        self.remaining_seconds -= elapsed
        self.remaining_meters -= distance
        self.last_update = now
        self.distance_since_delivery += distance
        return distance

    def leg_progress_at(self, now: float) -> float:
        if not self.moving or self.leg_duration_seconds <= 0:
            return 1.0
        elapsed = max(0.0, now - self.last_update) / self.multiplier
        remaining = max(0.0, self.remaining_seconds - elapsed)
        return min(1.0, 1.0 - remaining / self.leg_duration_seconds)

    def remaining_distance_at(self, now: float) -> float:
        if not self.remaining_seconds:
            return 0
        elapsed = min(self.remaining_seconds, (now - self.last_update) / self.multiplier)
        return self.remaining_meters * elapsed / self.remaining_seconds

    def projected_stops(
        self, now: float, routing: SimulationRouting, picking_seconds: int, service_seconds: int
    ) -> list[tuple[TripStop, float]]:
        projected = now + max(0.0, self.due - now)
        if self.moving:
            projected = self.with_service(self.stop, projected, picking_seconds, service_seconds)
        stops = [(self.stop, projected)]
        origin = self.stop.location
        for stop in self.stops[self.index + 1 :]:
            projected += routing.route(origin, stop.location).duration_seconds
            projected = self.with_service(stop, projected, picking_seconds, service_seconds)
            stops.append((stop, projected))
            origin = stop.location
        return stops

    def with_service(
        self, stop: TripStop, at: float, picking_seconds: int, service_seconds: int
    ) -> float:
        return (
            at + service_seconds
            if stop.order_id is not None
            else max(at, self.started + picking_seconds)
        )

    @property
    def due(self) -> float:
        return self.last_update + self.remaining_seconds * self.multiplier
