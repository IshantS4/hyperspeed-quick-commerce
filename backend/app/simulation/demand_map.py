from collections import Counter
from collections.abc import Iterable, Mapping
from datetime import timedelta
from functools import lru_cache

from app.models import Order
from app.optimization.geo_grid import Cell, GeoGridIndex
from app.optimization.geo_utils import unproject
from app.schemas.common import Coordinate
from app.schemas.simulation import ScheduledDisruption, SimulationDemandCell, SimulationScenario

from .generator import SIMULATION_START, ScenarioGenerator


def count_demand_cells(
    orders: Iterable[Order], cell_size_meters: int
) -> list[SimulationDemandCell]:
    grid = GeoGridIndex(cell_size_meters)
    counts = Counter(
        grid.cell_at(Coordinate.model_validate(order.customer_location)) for order in orders
    )
    return demand_cells(grid, counts)


def demand_cells(grid: GeoGridIndex, counts: Mapping[Cell, int]) -> list[SimulationDemandCell]:
    size = grid.cell_size_meters
    return [
        SimulationDemandCell(
            cell_id=grid.reference((x, y)).cell_id,
            location=unproject((x + 0.5) * size, (y + 0.5) * size),
            order_count=count,
        )
        for (x, y), count in sorted(counts.items())
    ]


@lru_cache(maxsize=16)
def replay_demand_cells(
    scenario_json: str, elapsed_seconds: int, applied_surges_json: tuple[str, ...], inclusive: bool
) -> tuple[SimulationDemandCell, ...]:
    scenario = SimulationScenario.model_validate_json(scenario_json)
    generator = ScenarioGenerator(scenario)
    orders = generator.generate().orders
    occurrences: Counter[str] = Counter()
    for saved in applied_surges_json:
        surge = ScheduledDisruption.model_validate_json(saved)
        orders.extend(generator.surge_orders(surge, occurrences[saved]))
        occurrences[saved] += 1
    cutoff = SIMULATION_START + timedelta(seconds=elapsed_seconds)
    return tuple(
        count_demand_cells(
            (
                order
                for order in orders
                if order.placed_at < cutoff or (inclusive and order.placed_at == cutoff)
            ),
            scenario.optimization_config.geo_grid_cell_size_meters,
        )
    )
