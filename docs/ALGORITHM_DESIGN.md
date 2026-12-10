# Algorithm design

## Dispatch cycle

Read eligible unassigned orders and current state. Find nearby stores and riders, filter hard constraints, score stores, match riders to tasks, and group compatible orders. Calculate a route and ETA, then validate the complete plan against fresh state. Commit reservations and assignments atomically before publishing events. Record reasons for selected and unassigned orders, solver status, decision latency, and route mode.

## Geo-Grid candidate search

Project coordinates into a suitable city metric coordinate system. Centralize projection and cell ID generation. Use configurable 500 m cells, search the home cell and adjacent cells, and expand in rings until enough eligible candidates are found or the configured search limit is reached. Rerank eligible candidates by road time where available. Safely update memberships as entities move. Bound candidate counts and record search radius/cell diagnostics. Work scales with the cells and memberships visited, so inspect dense cells in benchmarks.

## Eligibility and scoring

Require operating stores with sufficient available-to-promise stock for every requested SKU and enough load capacity. Require available riders with capacity and compliant shift, workload, and break state. Revalidate stock, load, capacity, SLA, and rider safety before commit.

Minimize a versioned weighted cost combining normalized travel time, load, and lateness risk, with a stock coverage benefit applied after eligibility checks. Keep normalization, score range, and weights together in `OptimizationConfig` and record the version in run metadata. Use a stable entity ID or stable input order for ties. Score evaluation grows with the number of eligible candidates after travel estimates have been fetched.

## Matching, batching, and routing

- Use SciPy Hungarian matching when a one-to-one rider-slot/task matrix is valid. Include pickup and delivery time, heading compatibility, load, remaining capacity, and SLA risk. A batch is a single task; exclude infeasible pairs. Matrix storage scales with eligible riders times candidate tasks.
- Use savings-based batching such as Clarke–Wright for compatible nearby orders. A full pairwise savings pass scales quadratically in the candidate order count, so use bounded candidate sets. Keep only merges that respect fulfilment compatibility, rider capacity, pickup precedence, SLA, workload, and route limits. Record member orders, stop sequence, and expected savings.
- Use configured OSRM, then local or cached graph routing with A*, then a documented simulated travel-time model. For multi-stop ordering, use OR-Tools where appropriate. Record the route mode, distances, durations, ordered stops, and solver status.
- Build ETA from picking, dispatch, rider travel, and each order's position in the route. Return a pending or unavailable ETA when inputs are insufficient and record actual delivery times for evaluation.

## Replanning and fallback

Use a configurable 20–30 second cadence with a 30-second default, plus supported triggers for incoming demand, rider availability, and disruptions. Demand surges enqueue work, rain changes travel-time multipliers, a shortage removes ineligible riders, and stock-outs prompt alternate store selection. Record affected entities and actions. For solver timeout or failure, use a feasible greedy fallback and enforce all hard checks. Record `solver_status`, `solver_duration_seconds`, `fallback_used`, and `fallback_reason`. Measure compute latency independently of planning cadence.
