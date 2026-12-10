from collections import Counter, defaultdict
from collections.abc import Callable, Iterable
from dataclasses import dataclass
from math import floor
from threading import RLock
from typing import Literal
from uuid import UUID, uuid4

from redis import Redis, RedisError

from app.schemas.common import Coordinate, GeoGridCell, GeoGridReference

from .geo_utils import project, unproject

Kind = Literal["store", "rider", "order"]
Cell = tuple[int, int]
Membership = tuple[Kind, UUID]
KINDS: tuple[Kind, ...] = ("store", "rider", "order")
SNAPSHOT_TTL_SECONDS = 600


class InMemoryGeoGridAdapter:
    def __init__(self) -> None:
        self.memberships: dict[Membership, Cell] = {}
        self.cells: dict[tuple[Kind, Cell], set[UUID]] = defaultdict(set)
        self.counts: Counter[Kind] = Counter()

    def update(self, kind: Kind, entity_id: UUID, cell: Cell | None) -> None:
        previous = self.memberships.pop((kind, entity_id), None)
        if previous is not None:
            key = (kind, previous)
            self.cells[key].remove(entity_id)
            if not self.cells[key]:
                del self.cells[key]
            self.counts[kind] -= 1
        if cell is not None:
            self.memberships[kind, entity_id] = cell
            self.cells[kind, cell].add(entity_id)
            self.counts[kind] += 1

    def members(self, kind: Kind, cells: Iterable[Cell]) -> list[UUID]:
        return sorted(entity_id for cell in cells for entity_id in self.cells.get((kind, cell), ()))


class RedisGeoGridAdapter:
    """Index one PostgreSQL snapshot, using lexicographic cell prefixes in a sorted set."""

    def __init__(self, client: Redis) -> None:
        self.client = client
        self.key = f"hyperspeed:geo-grid:{uuid4()}"

    @staticmethod
    def prefix(kind: Kind, cell: Cell) -> str:
        return f"{kind}:{cell[0]}:{cell[1]}:"

    def write(
        self,
        previous: Iterable[tuple[Kind, UUID, Cell]],
        current: Iterable[tuple[Kind, UUID, Cell]],
    ) -> None:
        remove = [self.prefix(kind, cell) + str(entity_id) for kind, entity_id, cell in previous]
        add = {self.prefix(kind, cell) + str(entity_id): 0 for kind, entity_id, cell in current}
        if not remove and not add:
            return
        with self.client.pipeline() as pipe:
            if remove:
                pipe.zrem(self.key, *remove)
            if add:
                pipe.zadd(self.key, add)
            pipe.expire(self.key, SNAPSHOT_TTL_SECONDS)
            pipe.execute()

    def members(self, kind: Kind, cells: Iterable[Cell]) -> list[UUID]:
        with self.client.pipeline() as pipe:
            for cell in cells:
                prefix = self.prefix(kind, cell)
                pipe.zrangebylex(self.key, f"[{prefix}", f"[{prefix}g")
            # A missing snapshot with known members must fall back to the in-process copy.
            pipe.exists(self.key)
            *ranges, exists = pipe.execute()
        if not exists:
            raise RedisError("Geo-grid snapshot expired")
        return sorted(
            UUID(value[-36:].decode() if isinstance(value, bytes) else value[-36:])
            for values in ranges
            for value in values
        )


@dataclass(frozen=True)
class GridSearch:
    cell: GeoGridReference
    entity_ids: tuple[UUID, ...]
    rings_searched: int
    search_radius_meters: int


def ring_cells(origin: Cell, ring: int) -> Iterable[Cell]:
    x, y = origin
    if ring == 0:
        yield origin
        return
    for column in range(x - ring, x + ring + 1):
        yield column, y - ring
        yield column, y + ring
    for row in range(y - ring + 1, y + ring):
        yield x - ring, row
        yield x + ring, row


class GeoGridIndex:
    def __init__(
        self, cell_size_meters: int = 500, redis_adapter: RedisGeoGridAdapter | None = None
    ) -> None:
        if cell_size_meters <= 0:
            raise ValueError("Geo-grid cell size must be positive")
        self.cell_size_meters = cell_size_meters
        self.memory = InMemoryGeoGridAdapter()
        self.redis = redis_adapter
        self.degraded = False
        self.lock = RLock()

    def cell_at(self, location: Coordinate) -> Cell:
        # Round projection noise at exact metre boundaries before flooring signed indices.
        x, y = project(location)
        return floor(round(x, 8) / self.cell_size_meters), floor(
            round(y, 8) / self.cell_size_meters
        )

    def reference(self, cell: Cell) -> GeoGridReference:
        x, y = cell
        return GeoGridReference(
            cell_id=f"grid-{self.cell_size_meters}m-{x}-{y}", grid_x=x, grid_y=y
        )

    def add(self, kind: Kind, entity_id: UUID, location: Coordinate) -> None:
        self.update(kind, entity_id, location)

    def update(self, kind: Kind, entity_id: UUID, location: Coordinate) -> None:
        self.update_many([(kind, entity_id, location)])

    def remove(self, kind: Kind, entity_id: UUID) -> None:
        self.update_many([(kind, entity_id, None)])

    def update_many(self, entities: Iterable[tuple[Kind, UUID, Coordinate | None]]) -> None:
        changes = {(kind, entity_id): location for kind, entity_id, location in entities}
        previous, current = [], []
        with self.lock:
            for (kind, entity_id), location in changes.items():
                before = self.memory.memberships.get((kind, entity_id))
                after = self.cell_at(location) if location is not None else None
                if before == after:
                    continue
                if before is not None:
                    previous.append((kind, entity_id, before))
                if after is not None:
                    current.append((kind, entity_id, after))
                self.memory.update(kind, entity_id, after)
            if self.redis and not self.degraded:
                try:
                    self.redis.write(previous, current)
                except RedisError:
                    self.degraded = True

    def _members(self, kind: Kind, cells: list[Cell]) -> list[UUID]:
        if self.redis and not self.degraded and self.memory.memberships:
            try:
                return self.redis.members(kind, cells)
            except RedisError:
                self.degraded = True
        return self.memory.members(kind, cells)

    def cell(self, location: Coordinate) -> GeoGridCell:
        x, y = cell = self.cell_at(location)
        center = unproject((x + 0.5) * self.cell_size_meters, (y + 0.5) * self.cell_size_meters)
        with self.lock:
            members = {f"{kind}_ids": self._members(kind, [cell]) for kind in KINDS}
        return GeoGridCell(
            **self.reference(cell).model_dump(),
            center_latitude=center.latitude,
            center_longitude=center.longitude,
            **members,
        )

    def search(
        self,
        kind: Kind,
        location: Coordinate,
        *,
        max_rings: int,
        limit: int,
        eligible: Callable[[UUID], bool],
    ) -> GridSearch:
        if max_rings < 0 or limit <= 0:
            raise ValueError("Search requires nonnegative rings and a positive candidate limit")
        origin = self.cell_at(location)
        found: list[UUID] = []
        visited = 0
        with self.lock:
            for ring in range(max_rings + 1):
                members = self._members(kind, list(ring_cells(origin, ring)))
                visited += len(members)
                for item in members:
                    if eligible(item):
                        found.append(item)
                        if len(found) == limit:
                            break
                if len(found) == limit or visited == self.memory.counts[kind]:
                    break
        return GridSearch(
            self.reference(origin), tuple(found[:limit]), ring, (ring + 1) * self.cell_size_meters
        )
