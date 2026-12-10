# Simulation and benchmarks

## Run the demo

Run the fixed judge pair from the repository root on Windows. The script starts the Docker backend, applies migrations, seeds the operations data and waits for the saved comparison.

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\scripts\judge_demo.ps1
```

For configurable runs, use the simulation CLI directly.

```powershell
docker compose exec -T backend alembic upgrade head
docker compose exec -T -w / backend python scripts/run_simulation.py
docker compose exec -T -w / backend python scripts/run_simulation.py --hours 1 --orders-per-day 480 --riders 8
```

The default CLI submits both policies and prints the saved run IDs, final metrics and comparison. Use `--mode baseline` or `--mode optimized` for a single run, and `--scenario` for a JSON creation body from a file or `--scenario -` to read it from standard input. `--ids-only` prints the IDs after the requested runs and comparison complete. For an interactive hour, set `simulation_seconds_per_wall_second` to 120 in the creation body. While the run is running, post a disruption, then inspect run detail for the simulated trigger time, decisions, changed ETAs and example dispatch. The scenario lists the seeded store and rider IDs for targeting disruptions. The API contract documents the allowed scopes and response fields.

## Scenario and comparison

`Bengaluru Peak Hour — Demo` uses seed 42, three dark stores, 30 riders, 40 SKUs and 2,000 base orders in 24 hours. Demand rises during morning and evening windows and falls overnight. Shorter scenarios prorate the base order count and scale the default peak windows. The scheduled surge adds seeded orders during its window. Regional rain and a temporary SKU stock-out are also scheduled by default.

Both policies use one event queue and the same seeded orders, inventory, riders, disruption inputs and synthetic Bengaluru road graph. The graph models directional congestion. The baseline chooses the nearest open store with full SKU availability and sufficient load capacity by routed distance from store to drop-off, then picks the first eligible rider by continuous availability time and seeded rider ID. It assigns one order at a time. The optimized policy runs the Phase 3 Geo-Grid, scoring, savings batching, matching and route solver at the configured cadence and on urgent arrivals, disruptions and resource availability changes. Both policies enforce the same SLA, store load, inventory, rider capacity, break, shift and workload checks.

Rider shifts cover successive parts of the demo day. Breaks and shortage-induced offline time reduce available rider-hours. A rider already serving an order during a shortage finishes the committed trip before going offline. Weather changes apply to travel in progress as well as future legs, using the largest active multiplier at either leg endpoint. Both policies reserve enough shift, workload and break time to finish committed routes at the largest supported rain multiplier. Stock-outs temporarily withhold uncommitted units. Surge placement, shortage selection, and stock-out targets are independent of the dispatch policy.

PostgreSQL stores each scenario and run snapshot, the seed, algorithm version, disruption effects and KPI checkpoints. Replaying the same inputs reproduces operational KPIs. The simulated solver uses a bounded assignment matrix and a deterministic route solution limit. Decision latency measures elapsed wall time and varies by execution. An interrupted run keeps its last committed checkpoint and becomes failed. Reruns receive fresh IDs. Comparison requires equivalent snapshots and the same effective disruption schedule, including live injections at their committed simulated offsets. Run-level KPIs use the same placed-order cohort and measurement window. Matched deliveries report delivery time and SLA on the intersection of fulfilled order IDs, and ETA error on the subset with both first predictions.

## KPI definitions

| KPI | Formula |
|---|---|
| Average delivery time (minutes) | Mean of `delivered_at - placed_at` for delivered orders, divided by 60. |
| Within SLA (%) | 100 × orders delivered at or before their deadline ÷ delivered orders. Undelivered orders appear separately. |
| Total distance (km) | Road distance credited at completed delivery stops ÷ 1,000. Each leg is counted once. A shared pickup leg is credited at the first completed drop-off. |
| Modeled cost per order (INR) | `(traversed_km × 3 INR/km + working_rider_hours × 90 INR/hour) / fulfilled_orders` at default rates. Includes work in progress through the run boundary. Costs use the saved `SIMULATION_DISTANCE_COST_INR_PER_KM` and `SIMULATION_RIDER_COST_INR_PER_HOUR` settings. |
| Orders per rider-hour | Completed orders ÷ total available rider-hours, including working time. |
| Rider utilization (%) | 100 × assigned and on-delivery time ÷ available time. The denominator includes idle time on shift and excludes breaks or offline time. |
| Delayed orders | `delayed_order_count` counts deliveries after their deadline. `outstanding_sla_breach_order_count` counts undelivered orders whose deadlines have passed, a subset of `undelivered_order_count`. |
| ETA MAE (minutes) | Mean absolute error of the first dispatch prediction versus actual delivery time, divided by 60. Live weather updates refresh the operational ETA. |
| Decision latency (seconds) | Measured wall time per nonempty planning cycle, including routing. Report sum and linear-interpolated p50/p95/max. Per-order percentiles divide each cycle by the active input orders evaluated by that cycle. The aggregate per-order figure divides total elapsed time by the total evaluated orders across cycles. |

An empty denominator produces null. A planning cycle can evaluate queued orders seen in previous cycles. A zero baseline produces a null relative delta. SLA is checked at assignment. Later travel disruptions can cause a committed delivery to miss it.

## Measured seed-42 demo

One paired Phase 6 replication on December 10, 2026 (IST), used the 24-hour `Bengaluru Peak Hour — Demo` scenario and `local_graph` routing. Both policies received 2,157 placements and applied the same demand surge, rain and store stock-out schedule.

| Metric | Baseline | Optimized |
|---|---:|---:|
| Delivered orders | 1,110 | 1,280 |
| Undelivered orders | 1,047 | 877 |
| Undelivered past SLA | 1,027 | 855 |
| Delivered after SLA | 9 | 7 |
| Average delivery time (min) | 16.386 | 14.523 |
| Within SLA among completed (%) | 99.189 | 99.453 |
| Modeled cost per order (INR) | 22.1307 | 18.5890 |
| Orders per rider-hour | 4.933 | 5.689 |
| Rider utilization (%) | 68.025 | 65.837 |
| Total distance (km) | 3,596.672 | 3,487.323 |
| ETA MAE (min) | 0.030 | 0.046 |
| Decision latency p50 (s) | 0.0165 | 0.0949 |
| Decision latency p95 (s) | 0.0952 | 0.7807 |

Saved run IDs are `15d54476-53fe-4701-bf5a-0e98481095d3` (baseline) and `4cc9bc6e-a3f0-4cbb-9d33-8fec1a172488` (optimized). The optimized run saved a three-order route sample. Across the full runs, optimized dispatch delivered 170 more orders and lowered mean delivery time by 11.37%. Within-SLA delivery rose by 0.26 percentage points (0.27% relative). Among 965 deliveries shared by both runs, mean delivery time fell from 16.161 to 13.833 minutes (14.41%) and within-SLA delivery rose from 99.378% to 99.689%. This synthetic seed fell short of the brief’s 15% delivery-time or 20% within-SLA improvement target.

### Hard-constraint verification

Deterministic replays of both saved configurations matched the order inputs and the saved operational KPIs at database precision. The [simulation safety checks](../backend/tests/unit/test_simulation_engine.py) observed inventory, store load, rider load and order status changes throughout each replay. There were zero negative-stock, capacity, on-break assignment or invalid order-transition violations across 7,770 baseline and 8,960 optimized transitions. The PostgreSQL inventory tests also passed a concurrent reservation race and verified that a rejected multi-SKU reservation leaves other stock unchanged.

### Three scaled replications

The one-hour CLI command above was run with `--seed 42`, `--seed 43`, and `--seed 44`. Each replication used 20 base orders, eight riders and the default disruption schedule scaled to one hour.

| Seed | Delivered by baseline / optimized | Delivered by both | Matched mean delivery time, baseline / optimized (min) | Matched time change |
|---|---:|---:|---:|---:|
| 42 | 11 / 16 | 11 | 8.909 / 6.667 | −25.16% |
| 43 | 13 / 14 | 13 | 12.051 / 8.907 | −26.09% |
| 44 | 11 / 15 | 11 | 11.354 / 7.522 | −33.75% |

## Measured dispatch benchmark

```powershell
docker compose exec -T -w / backend python scripts/benchmark_dispatch.py
```

Measured December 10, 2026, from 23:28:58 to 23:29:20 IST using algorithm `phase4-1/dispatch-1`, seed 42, ten repetitions, 550 simultaneous active orders per repetition, six stores, 90 available riders and 40 SKUs. Each cycle assigned 120 orders. Each repetition used a fresh route cache and performed 5,696 route lookups with 1,395 provider cache misses. Rider matching reported `optimal` with no cycle-level fallback in all ten samples. The script reports UTC compute timestamps and solver status per repetition.

| Wall-clock seconds | p50 | p95 | Max |
|---|---:|---:|---:|
| Planning cycle | 1.850371 | 2.495572 | 2.683950 |
| Planning cycle per active input order | 0.003364 | 0.004537 | 0.004880 |
| Rider matching component | 0.009729 | 0.012714 | 0.013523 |
| Local routing provider component | 0.244405 | 0.279802 | 0.285760 |

Total planning time was 19.258135 seconds across ten cycles. Aggregate normalized latency was 0.003501 seconds per active input order. Routing mode was `local_graph` with `OSRM_ENABLED=false` and zero external routing time. Planning latency covers candidate selection, batching, matching, route solving and in-memory assignment. API, PostgreSQL and WebSocket transport are outside the timed section. Normalization divides the timing by all 550 active orders considered in each cycle.

Docker Desktop engine 29.9.2 ran the benchmark in the Compose backend container on x86-64 WSL2 Linux kernel 6.18.58.1, with CPython 3.12.16 and glibc 2.41. The host CPU was an Intel Core i5-9300HF. The container had affinity for eight logical CPUs, no cgroup CPU or memory cap, and approximately 7.72 GiB available to Docker Desktop.
