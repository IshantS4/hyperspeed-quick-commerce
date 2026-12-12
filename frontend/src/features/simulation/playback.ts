import type { components } from '../../types/api';

export const LIVE_SIMULATION_SECONDS_PER_WALL_SECOND = 15;

export function liveDemandProfile(durationHours: number) {
  return [{
    starts_at_seconds: 0,
    ends_at_seconds: durationHours * 3600,
    demand_multiplier: 1,
  }];
}

export const simulation2Request = {
  preset: 'simulation_2',
  name: 'Simulation 2',
  baseline_policy: 'nearest_store_first_available_rider',
  include_demand_surge: false,
  include_rain_disruption: false,
  include_rider_shortage: false,
  include_store_stock_out: false,
  simulation_seconds_per_wall_second: LIVE_SIMULATION_SECONDS_PER_WALL_SECOND,
} satisfies components['schemas']['SimulationCreateRequest'];
