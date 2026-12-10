from dataclasses import dataclass

from app.core.config import Settings


@dataclass(frozen=True)
class OptimizationConfig:
    settings: Settings
    rider_pickup_weight: float = 0.30
    rider_duration_weight: float = 0.25
    rider_distance_weight: float = 0.10
    rider_heading_weight: float = 0.05
    rider_load_weight: float = 0.10
    rider_sla_weight: float = 0.20
    max_assignment_pairs: int = 10_000
    deterministic: bool = False

    @property
    def version(self) -> str:
        return self.settings.optimization_config_version

    @staticmethod
    def normalize(value: float, limit: float) -> float:
        return min(1.0, max(0.0, value / limit)) if limit > 0 else 1.0

    def store_cost(self, travel: float, load: float, risk: float, coverage: float) -> float:
        settings = self.settings
        components = (
            (settings.store_travel_time_weight, travel),
            (settings.store_load_weight, load),
            (settings.store_sla_risk_weight, risk),
            (settings.store_stock_coverage_weight, 1 - coverage),
        )
        return sum(weight * value for weight, value in components) / (
            sum(weight for weight, _ in components) or 1
        )

    def rider_cost(
        self,
        pickup_seconds: float,
        duration_seconds: float,
        distance_meters: float,
        heading_cost: float,
        load: float,
        risk: float,
    ) -> float:
        settings = self.settings
        return (
            self.rider_pickup_weight * self.normalize(pickup_seconds, settings.order_sla_seconds)
            + self.rider_duration_weight
            * self.normalize(duration_seconds, settings.order_sla_seconds)
            + self.rider_distance_weight
            * self.normalize(distance_meters, settings.max_batch_distance_meters)
            + self.rider_heading_weight * heading_cost
            + self.rider_load_weight * load
            + self.rider_sla_weight * risk
        )
