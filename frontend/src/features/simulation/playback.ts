export const LIVE_SIMULATION_SECONDS_PER_WALL_SECOND = 15;

export function liveDemandProfile(durationHours: number) {
  return [{
    starts_at_seconds: 0,
    ends_at_seconds: durationHours * 3600,
    demand_multiplier: 1,
  }];
}
