# Simulation and benchmarks

## Qualifying scenario

Use a configurable seeded synthetic city zone. The initial Bengaluru Peak Hour demo uses 3 stores, 30 riders, 2,000 orders in 24 hours, 40 SKUs, and seed 42. Generate non-uniform road travel times, SKU-level stock, rider shifts and breaks, and timed demand peaks. The demo includes a demand surge and at least one other disruption. Support rain, rider shortage, and store stock-out injection and capture the resulting dispatch changes.

## Fair baseline and reproducibility

`nearest_store_first_available_rider` chooses the nearest eligible store and then the first available eligible rider using stable FIFO/availability ordering. Use simple routing with the same provider and travel-time data as the optimized run, without advanced batching. Both policies share the simulator, initial fleet and inventory, demand, road graph, scenario seed, disruption schedule, SLA, and safety rules.

Persist a new run ID, seed, versioned config snapshot, algorithm version, routing mode, and status per run. For stochastic experiments use paired seeds and report replication count and variability. Show absolute values and percentage deltas on matching cohorts and label all results as simulation.

## KPI definitions

| KPI | Formula |
|---|---|
| Average delivery time (minutes) | Mean `delivered_at - placed_at` among delivered orders, converted to minutes. |
| On-time rate (%) | 100 × deliveries with `delivered_at <= sla_deadline_at` / eligible completed orders. Report undelivered orders separately, including outstanding breaches. |
| Total distance (km) | Sum completed-delivery road-route distance in meters and divide by 1,000. |
| Cost per order (INR) | Total modeled operating cost / fulfilled orders. Publish the distance/fuel, rider-time, or other configured coefficients used for each measured run. |
| Orders per rider-hour | Completed orders / total active rider-hours in the simulation window. |
| Rider utilization (%) | 100 × working time / available scheduled working time. Apply the same break and offline treatment to both policies. |
| Delayed orders | Report delivered-after-SLA and still-undelivered-past-SLA counts separately. |
| ETA MAE (minutes) | Mean absolute difference between predicted and actual delivery timestamps, converted to minutes, for orders with both timestamps. Use the same prediction cutoff in both policies. |
| Decision latency (seconds) | Wall-clock elapsed time for decision and routing computation, with batch and per-order results shown independently. |

## Benchmark method and targets

At 500+ concurrent active orders, record wall-clock start/end, candidate counts, route matrix calls, solver/fallback details, runtime/hardware, routing mode, command, config, and seed. Report p50, p95, and maximum latency, total planning time, and normalized seconds per order. Report solver compute and external provider latency independently.

The acceptance targets are at least 15% lower average delivery time or 20% higher on-time rate, no increase in cost per order, dispatch and routing under 2 seconds per order at the stated concurrency, and ETA MAE below 2 minutes. Phase 0 has no measured runs.
