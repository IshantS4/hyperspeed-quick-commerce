# Algorithm design

## Dispatch cycle

The planner locks the selected orders and matching data-mode riders, stores, and SKU rows in a consistent order. It tentatively allocates stock and capacity to stores, makes feasible batches, and matches each batch or singleton to a rider. Unmatched orders get a singleton retry against the remaining resources and can use another eligible store. Each route is rechecked at persistence time. PostgreSQL commits stock reservations, load and rider state, plan and route rows, and ETA predictions together. Transactional notifications reach WebSocket subscribers after commit.

## Geo-Grid candidate search

Use a local equirectangular projection centered at 12.9716° N, 77.5946° E, with coordinates in meters. Floor the east and north axes into half-open 500 m cells, including signed indices west and south of the origin. Search concentric square rings, beginning at the home cell, up to 24 rings or 12 eligible candidates by default. Evaluate hard eligibility while expanding the rings. Use sorted IDs within a ring and report the outer grid radius in meters. Each planning cycle indexes the locked PostgreSQL snapshot. The optional Redis adapter uses an expiring sorted set with cell prefixes and falls back to its in-memory copy after an outage or expired snapshot. Plan diagnostics then report `degraded`.

## Eligibility and scoring

Require open stores with sufficient available-to-promise stock for every requested SKU and space for another order. Accepted, picking and ready orders use the stock and capacity they already hold at their assigned store. Require available riders with capacity and enough time before the next break, shift end, and daily workload limit to complete the route. Revalidate stock, load, capacity, SLA, and rider safety before commit.

Minimize a weighted mean on [0, 1] of travel time divided by the default order SLA, store load divided by capacity, estimated fulfillment time divided by remaining SLA, and uncovered stock fraction. Clamp components to [0, 1]. Default weights are 0.40, 0.20, 0.30, and 0.10, respectively. Full stock coverage gates eligibility, so its cost is zero for eligible candidates. Ties use ascending store ID. Compare scores from the same `optimization_config_version`, which is saved in the plan diagnostics.

## Matching, batching, and routing

- SciPy Hungarian matching minimizes bounded, normalized costs over a one-task-per-rider matrix. Cost uses pickup travel time, full trip time and distance, heading change, projected load, and per-order SLA risk. Infeasible pairs are forbidden. Stable ID ordering breaks ties. The greedy fallback allocates earliest deadlines first, then uses the cheapest feasible unused rider. It covers insufficient slots, infeasible or oversized matrices, and timeout or solver failure.
- Directed Clarke–Wright savings rank shared-store endpoint merges. Candidate dropoffs are at most 1,500 m apart by default. Merges must reduce estimated fulfillment time, fit a real rider, and meet each delivery deadline and the earliest member deadline for completion of the entire batch. The defaults are three orders, 5,000 m and 900 seconds for the complete rider trip. The assignment and its route preserve order membership and stops. The batch stores the estimated savings from the merge.
- OSRM is optional. The local fallback uses A* on a deterministic directed Bengaluru grid graph with 400 m default road spacing, different corridor speeds, and short point-to-road access connectors. The last fallback multiplies great-circle distance by a 1.35 detour factor and uses a configured speed. Each estimate carries its source mode. A mixed route reports the least authoritative mode among its legs. The configured rain multiplier slows travel across the region. An active run-wide rain disruption can increase the multiplier for that run.
- OR-Tools optimizes an open, multi-stop trip from the shared pickup store. It uses distance and time limits and preserves the earliest order deadline. If a feasible alternative cannot be found, the validated batch sequence is used. Pickup readiness is the later of rider arrival and the 60-second default picking estimate for orders still awaiting picking. Each ETA includes its position in the route and the configured dropoff service time. Customer ETA confidence is null until calibrated.

## Replanning and fallback

The dispatch endpoint runs one cycle on demand. The planning-window value defaults to 30 seconds. The matching budget is 1 second by default and recorded matching duration includes matrix and fallback work. Route solvers have the same configured budget per batch. End-to-end decision latency includes snapshot reads, routing, and assignment work through final validation and scheduling of persistence. Periodic and disruption-driven scheduling builds on the cycle in later phases.
