from functools import lru_cache
from pathlib import Path
from typing import Annotated

from pydantic import AnyHttpUrl, Field, PositiveFloat, PositiveInt, SecretStr
from pydantic_settings import BaseSettings, SettingsConfigDict

ROOT_DIR = Path(__file__).resolve().parents[3]
DEFAULT_PLANNING_WINDOW_SECONDS = 30
DEFAULT_PAGE_SIZE = 50
MAX_PAGE_SIZE = 100
DEFAULT_STORE_COUNT = 3
DEFAULT_RIDER_COUNT = 30
DEFAULT_ORDERS_PER_DAY = 2000
DEFAULT_RANDOM_SEED = 42
DEFAULT_SKU_COUNT = 40
DEFAULT_SCENARIO_DURATION_HOURS = 24


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=ROOT_DIR / ".env", env_file_encoding="utf-8", extra="ignore"
    )

    app_env: str = "development"
    api_v1_prefix: str = "/api/v1"
    frontend_origin: AnyHttpUrl = Field(default="http://localhost:5173")
    database_url: SecretStr = Field(
        default=SecretStr("postgresql+psycopg://postgres:postgres@localhost:5432/hyperspeed")
    )
    redis_url: SecretStr = Field(default=SecretStr("redis://localhost:6379/0"))
    osrm_base_url: AnyHttpUrl = Field(default="http://localhost:5000")
    osrm_enabled: bool = False
    osrm_health_latitude: Annotated[float, Field(ge=-90, le=90)] = 12.9716
    osrm_health_longitude: Annotated[float, Field(ge=-180, le=180)] = 77.5946
    dependency_health_timeout_seconds: PositiveFloat = 2.0
    map_tile_url: str = ""
    map_attribution: str = "© OpenStreetMap contributors"
    google_maps_api_key: SecretStr = Field(default=SecretStr(""))
    traffic_provider_api_key: SecretStr = Field(default=SecretStr(""))
    inventory_provider_api_key: SecretStr = Field(default=SecretStr(""))

    geo_grid_cell_size_meters: PositiveInt = 500
    reoptimization_interval_seconds: PositiveInt = DEFAULT_PLANNING_WINDOW_SECONDS
    order_sla_seconds: PositiveInt = 1200
    sla_at_risk_window_seconds: PositiveInt = 300
    solver_timeout_seconds: PositiveFloat = 1.0
    optimization_config_version: str = "1"
    store_travel_time_weight: float = Field(default=0.4, ge=0, le=1)
    store_load_weight: float = Field(default=0.2, ge=0, le=1)
    store_sla_risk_weight: float = Field(default=0.3, ge=0, le=1)
    store_stock_coverage_weight: float = Field(default=0.1, ge=0, le=1)
    default_store_load_capacity: PositiveInt = 20
    default_rider_max_order_capacity: PositiveInt = 3
    rider_max_workload_seconds: PositiveInt = 28800
    rider_max_work_before_break_seconds: PositiveInt = 14400
    rider_break_duration_seconds: PositiveInt = 1800
    max_batch_order_count: PositiveInt = 3
    max_batch_distance_meters: PositiveInt = 5000
    max_batch_duration_seconds: PositiveInt = 900

    simulation_default_store_count: PositiveInt = DEFAULT_STORE_COUNT
    simulation_default_rider_count: PositiveInt = DEFAULT_RIDER_COUNT
    simulation_default_orders_per_day: PositiveInt = DEFAULT_ORDERS_PER_DAY
    simulation_default_random_seed: int = Field(default=DEFAULT_RANDOM_SEED, ge=0)
    simulation_default_sku_count: PositiveInt = DEFAULT_SKU_COUNT
    simulation_default_scenario_duration_hours: PositiveInt = DEFAULT_SCENARIO_DURATION_HOURS


@lru_cache
def get_settings() -> Settings:
    return Settings()
