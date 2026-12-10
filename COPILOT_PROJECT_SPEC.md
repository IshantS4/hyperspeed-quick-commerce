# HyperSpeed Quick Commerce — Master Project Specification for GitHub Copilot

> **Purpose:** This is the source-of-truth implementation brief for GitHub Copilot in VS Code. Read this file before creating or modifying code. It defines the product scope, architecture, terminology, naming conventions, data contracts, algorithms, team boundaries, testing rules and integration expectations for **HyperSpeed Quick Commerce**, by **Team Binary Bandits**.
>
> **Primary rule:** Frontend and backend must be independently implementable against the same stable API contract. Do not invent new field names, duplicate business logic in the frontend, silently change a schema, or introduce a new technology without documenting the change and updating the contract.

---

## 1. Project identity and objective

- **Project:** HyperSpeed Quick Commerce
- **Team:** Binary Bandits
- **Team leader:** Adi Litoria
- **Team members:** Ishant Sharma, Vansh Jain, Shivansh Gupta
- **Project type:** Hackathon prototype for intelligent quick-commerce operations and delivery-dispatch optimization.
- **Primary objective:** Build an end-to-end, reproducible simulator and operations platform that makes coordinated decisions across store selection, rider assignment, order batching and delivery routing.

HyperSpeed is not merely a shortest-route finder. It is an **operations optimization engine** that evaluates the store, rider, batch and route decisions together, subject to inventory, rider capacity, store load, delivery SLA and operational safety constraints.

The prototype must demonstrate the complete flow:

`Order placed → Candidate stores/riders found → Store selected → Rider assigned → Compatible orders batched → Route optimized → Dispatch published → Live status/metrics updated → Re-optimization when conditions change`

### 1.1 Product promise

“Same city. A smarter dispatch.”

Optimize the whole delivery chain rather than independently choosing the nearest store, nearest rider or shortest route.

### 1.2 What success means

The system should make measurable, reproducible comparisons against a fair baseline in the same simulator and under identical scenarios. The targets in Section 14 are **acceptance targets**, not claims that have already been achieved in production.

---

## 2. Requirements from the supplied hackathon screenshots

Treat these as the product requirements for the prototype. Do not quietly downgrade them to optional features.

### 2.1 Required features

1. **One clear operational innovation** integrated into an end-to-end order flow. HyperSpeed's selected innovation is coordinated optimization of store selection, rider dispatch, order batching and routing. Do not attempt to claim that every possible quick-commerce innovation is implemented.
2. **A realistic city-zone simulator** with at least:
   - 3 dark stores;
   - 30 or more riders;
   - thousands of orders per simulated day;
   - realistic road-travel times;
   - demand peaks;
   - SKU-level inventory.
3. **A fair baseline:** implement a baseline policy in the same simulator. The default comparison policy for this project is **nearest eligible store + first available eligible rider**. Compare it and HyperSpeed using identical scenario inputs, demand, inventory, riders, road graph, constraints and random seed.
4. **Live operations visibility:** a real-time dashboard showing orders, store load, rider positions and status, SLA breaches and key performance indicators.
5. **Adaptive decisions:** respond to demand surges and disruptions such as rain, rider shortages and store stock-outs. The simulator must be able to introduce these events; the engine must respond within its supported operating model.
6. **Customer delivery estimates:** predict an ETA and make it available to the customer-facing order flow when an order is placed. A complete consumer shopping application is not required for the MVP; a lightweight customer-order/ETA view or API demonstration is sufficient.

### 2.2 Operational value and safe operations

- Quantify **cost per order** and **orders per rider-hour**.
- Show rider utilization, ETA reliability and the share of orders meeting the promised SLA.
- Demonstrate end-to-end operations and adaptive responses.
- Do not recommend unsafe rider speeds or workloads.
- Respect configurable rider workload and break limits throughout the simulation.

### 2.3 Success targets from the brief

The prototype should aim to demonstrate:

- At least **15% lower average delivery time OR at least 20% higher on-time / within-SLA delivery rate** against the baseline on the same scenario.
- No increase in cost per order compared with the baseline.
- Dispatch and routing decisions in **under 2 seconds per order** at **500+ concurrent active orders**.
- ETA mean absolute error (MAE) **below 2 minutes**.
- Reproducible results that can be rerun by judges or reviewers.

These are targets to test. Never hard-code the target as a result, fabricate KPI values, or display a green “passed” badge until a recorded test run proves it.

### 2.4 “Show it working” demonstration requirements

A successful demo should:

1. Run baseline and proposed system on the same simulated day, including at least one demand surge and one disruption.
2. Show the complete order, store, dispatch and delivery flow, including adaptive response.
3. Present side-by-side KPI comparison and explain why the improvement occurs.
4. Provide reproducible scenario settings and random seeds so another person can rerun the test.

### 2.5 Optional ideas — keep separate from the MVP

The screenshots explicitly label these as optional. Design extension points for them, but do not let them block core work:

- Predictive positioning / pre-positioning inventory or riders ahead of forecast demand.
- Stock-out recovery by splitting orders across stores or suggesting substitutions.
- Rider-aware assignment incorporating fairness and fatigue.
- A fuller customer ordering prototype with recommendations and delivery-slot nudges.
- Use of an actual Indian-city road network / open maps beyond the initial simulator setup.

**Important distinction:** Safe workload and break limits are required. Advanced fairness/fatigue optimization is optional. Required stock-out handling must at least reject an ineligible store and consider another eligible store; splitting orders and substitutions are optional enhancements.

---

## 3. Existing solution design and agreed technical direction

Use the following stack unless a genuine compatibility issue is found. If a change is necessary, document the reason in `docs/DECISIONS.md` before changing it.

### 3.1 Frontend

- React
- TypeScript (strict mode)
- Vite
- Tailwind CSS
- Leaflet with OpenStreetMap-compatible map layers
- Recharts for KPI and simulation charts
- A typed API client generated from, or checked against, the backend OpenAPI specification
- WebSocket client for live operations updates

### 3.2 Backend

- Python
- FastAPI
- Pydantic request/response models
- SQLAlchemy 2.x (or another explicitly documented ORM; do not mix ORMs)
- PostgreSQL as the persistent database
- Redis for short-lived queues, live state/cache and pub/sub where needed
- WebSockets exposed through FastAPI

### 3.3 Optimization and simulation

- Google OR-Tools for vehicle-routing / constrained optimization where suitable
- SciPy Hungarian assignment for rider-task matching where a one-to-one assignment matrix is appropriate
- NetworkX for graph-based route calculations and graph utilities
- A* for graph pathfinding where the selected road graph supports it
- OSRM for road-network travel-time / route queries
- OpenStreetMap data for permitted map/road-network use
- SimPy may be used for discrete-event simulation. If it is not used, implement a clearly separated deterministic event loop; do not build two competing simulation engines.
- Synthetic data generator for stores, riders, orders, inventory, demand and disruptions

### 3.4 Local-first operation

The prototype must run without paid API keys. Implement local/synthetic and mock modes first. Real map, inventory or traffic credentials will be supplied later.

- No feature may require a production API key merely to start the application or run the demo simulator.
- OSRM must be configurable. Provide a local/mock fallback if no OSRM service is available.
- Map tiles may be remote in development, but provide a documented offline/demo fallback and visible attribution where required by the tile provider's licence.
- Do not scrape services or assume partner API credits are provided.

---

## 4. Non-negotiable engineering rules

Copilot must follow these rules on every task:

1. **Read before writing.** Inspect the existing repository, this specification, README and API contract before changing files. Do not overwrite an existing working implementation just to create a preferred scaffold.
2. **Contract first.** Backend schemas and OpenAPI define the interface. Frontend must not invent payloads. If a field changes, update backend schema, OpenAPI, examples, frontend types and tests together.
3. **Backend owns decisions.** All scoring, matching, batching, constraints, route choice, ETA computation, simulation and KPI aggregation belong in backend/domain services. Frontend renders results and sends user intent; it does not reimplement optimization algorithms.
4. **One source of truth.** Avoid duplicate definitions of enums, units, status transitions, scoring weights or route semantics across modules. Keep them in a named domain/config module and expose API schemas derived from them.
5. **Determinism.** Every simulation run has a stored random seed and config snapshot. Same code version + same seed + same config should reproduce the same input scenario and materially identical output, allowing for documented external routing variability.
6. **No fabricated output.** If real telemetry is unavailable, label data “SIMULATED” or “DEMO”. Never present synthetic values as live delivery performance.
7. **Safe constraints are hard constraints.** Stock availability, rider capacity, store load and workload/break restrictions cannot be overridden by a soft score.
8. **Graceful fallback.** If an external route API, Redis or live feed is unavailable, the app should show degraded/demo state and use the configured fallback where safe. Do not silently return fake “live” data.
9. **Typed and validated.** TypeScript strict mode; Pydantic validation; reject malformed coordinates, negative quantities, invalid status transitions, impossible time ranges and unknown enum values.
10. **No magic values.** Weights, capacities, grid size, planning windows, SLA, break/workload rules, simulator scale and timeouts must be config values with documented defaults.
11. **No giant files.** Separate routers, schemas, services, domain logic, adapters and UI components. Keep modules single-purpose.
12. **Tests accompany behavior.** Add or update tests for every algorithm, endpoint, status transition and contract change.
13. **No secrets in Git.** Never place API keys, passwords, tokens or private URLs in code, docs, fixtures, screenshots, logs or commits.
14. **Keep the demo runnable.** Every major change must preserve the documented local startup and seed/demo commands.
15. **Avoid unapproved scope growth.** Do not add payment, authentication provider, customer account system, real fleet integration or advanced ML unless explicitly requested.
16. **Communicate interface changes.** If a proposed change impacts the other team, update `docs/API_CONTRACT.md` and add a migration note before implementation.
17. **Use precise language.** “Re-optimization every 20–30 seconds” is a planning cadence, not a guarantee of sub-2-second solving under every condition. Benchmark and report these separately.

---

## 5. Repository structure

Use a monorepo so both teams share one source-controlled contract but can run their apps independently.

```text
hyperspeed-quick-commerce/
├── README.md
├── COPILOT_PROJECT_SPEC.md          # copy this file here unchanged
├── .gitignore
├── .env.example
├── docker-compose.yml               # postgres + redis + optional OSRM
├── docs/
│   ├── API_CONTRACT.md
│   ├── ARCHITECTURE.md
│   ├── DATA_DICTIONARY.md
│   ├── ALGORITHM_DESIGN.md
│   ├── SIMULATION_AND_BENCHMARKS.md
│   ├── DECISIONS.md
│   └── TEAM_WORKFLOW.md
├── backend/
│   ├── pyproject.toml
│   ├── alembic.ini
│   ├── alembic/
│   ├── app/
│   │   ├── main.py
│   │   ├── core/                    # settings, logging, exceptions
│   │   ├── api/v1/                  # routers and websocket endpoint
│   │   ├── schemas/                 # Pydantic API contracts
│   │   ├── models/                  # ORM models
│   │   ├── repositories/            # database queries
│   │   ├── domain/                  # enums, entities, constraints
│   │   ├── services/                # use cases / orchestration
│   │   ├── optimization/            # grid, scoring, assignment, batching, routing
│   │   ├── simulation/              # simulator, scenarios, synthetic data
│   │   ├── metrics/                 # KPIs and comparisons
│   │   ├── realtime/                # websocket events / redis pubsub
│   │   └── integrations/            # OSRM, OSM, inventory, external APIs
│   └── tests/
│       ├── unit/
│       ├── integration/
│       ├── contract/
│       └── performance/
├── frontend/
│   ├── package.json
│   ├── tsconfig.json
│   ├── vite.config.ts
│   └── src/
│       ├── app/
│       ├── api/                     # typed API client, websocket client
│       ├── components/
│       ├── features/
│       │   ├── dashboard/
│       │   ├── orders/
│       │   ├── stores/
│       │   ├── riders/
│       │   ├── live-map/
│       │   ├── simulation/
│       │   └── analytics/
│       ├── hooks/
│       ├── types/                   # generated or contract-derived types
│       ├── utils/
│       └── styles/
├── scripts/
│   ├── seed_demo_data.py
│   ├── run_simulation.py
│   ├── export_openapi.py
│   └── benchmark_dispatch.py
└── .github/workflows/               # lint, typecheck, tests
```

Names may be adjusted to match a repository that already exists, but preserve the separation of concerns.

---

## 6. Team boundaries and independent development

### 6.1 Backend team owns

- Database schema, migrations and persistence.
- Pydantic API request/response models.
- OpenAPI specification and endpoint behavior.
- Order, store, rider, route and simulation domain rules.
- Geo-Grid indexing, candidate search and spatial updates.
- Store scoring, rider matching, batching and route planning.
- ETA calculation and SLA calculations.
- Simulator, synthetic dataset generator, baseline strategy and KPI calculation.
- WebSocket event definitions and publishing.
- External integrations and fallback behavior.
- Unit, integration, contract and performance tests.

### 6.2 Frontend team owns

- Dashboard, orders, stores, riders, map, analytics and simulation screens.
- User interactions and presentation state.
- Typed API client and WebSocket subscription/reconnection.
- Map markers, route polylines, Geo-Grid overlays and filters.
- Charts and KPI comparison display.
- Loading, empty, error, stale-connection and simulated/live indicators.
- Client-side form validation for usability only; backend validation remains authoritative.
- Component and frontend tests.

### 6.3 Rules that keep both teams independent

- Frontend consumes only documented REST/WebSocket contracts. It must not query PostgreSQL, Redis or internal backend modules.
- Backend does not depend on React component structure or frontend state naming.
- Both teams use the same enum values and field names from the API contract.
- Frontend can work against a mock API server generated from OpenAPI while backend endpoints are in progress.
- Backend can test endpoints with generated fixtures without depending on UI code.
- Breaking API changes require explicit coordination and a versioned migration. Do not rename fields for stylistic reasons.
- Each PR should state which endpoints/schemas changed and whether the OpenAPI contract changed.
- Assign file ownership pragmatically. Do not allow two contributors to independently implement the same endpoint or duplicate domain algorithm.

---

## 7. Naming conventions and canonical vocabulary

These names are fixed for the project. Use them consistently in code, API payloads, database columns, fixtures and documentation.

### 7.1 Code naming

| Item | Convention | Example |
|---|---|---|
| Python variables/functions/modules | `snake_case` | `calculate_store_score()` |
| Python classes / Pydantic models | `PascalCase` | `DispatchPlanResponse` |
| Python constants | `UPPER_SNAKE_CASE` | `DEFAULT_GRID_CELL_SIZE_METERS` |
| TypeScript variables/functions | `camelCase` | `getDispatchPlan()` |
| React components / TS types | `PascalCase` | `OperationsDashboard` |
| TypeScript constants | `UPPER_SNAKE_CASE` | `API_BASE_URL` |
| Database tables/columns | `snake_case` | `order_items`, `created_at` |
| REST JSON fields | `snake_case` | `store_id`, `eta_seconds` |
| URL paths | plural nouns, lowercase | `/api/v1/orders` |
| Enum wire values | lowercase `snake_case` | `ready_for_dispatch` |
| Environment variables | `UPPER_SNAKE_CASE` | `OSRM_BASE_URL` |

Do not automatically convert API JSON keys to camelCase in one layer while another layer expects snake_case. Keep the wire format exactly as documented. TypeScript identifiers can be camelCase; object keys received from the API remain snake_case unless a single, documented client-wide transform is adopted and tested.

### 7.2 Canonical entity names

Use these exact nouns:

- `Order`
- `OrderItem`
- `Store` (the term “dark store” may appear in user-facing labels)
- `InventoryItem`
- `Rider`
- `RiderLocation`
- `GeoGridCell`
- `DispatchCandidate`
- `StoreScore`
- `RiderAssignment`
- `OrderBatch`
- `RoutePlan`
- `RouteStop`
- `EtaPrediction`
- `SimulationScenario`
- `SimulationRun`
- `KpiSnapshot`
- `DisruptionEvent`

Avoid synonyms like `courier`, `delivery_partner`, `shop`, `hub`, `job`, `trip` unless an external API requires them. Map external terminology into the canonical internal model at the adapter boundary.

### 7.3 Units and formatting

Use explicit units in field names and document any exceptions:

- Distance: meters (`_meters`); display kilometers by dividing by 1000.
- Duration/latency: seconds (`_seconds`); display minutes by dividing by 60.
- Speed: meters per second (`_meters_per_second`) internally.
- Coordinates: decimal degrees (`latitude`, `longitude`); latitude first, longitude second.
- Timestamps: UTC ISO 8601 with timezone, e.g. `2026-12-06T08:30:00Z`.
- Currency: INR; use decimal/NUMERIC in database and numeric JSON values with explicit `_inr` suffix where monetary units are part of a metric.
- Percentages: represent as `0–100` values in API responses and suffix fields with `_percent`.
- IDs: UUID strings externally; use `id` for a row/entity ID and explicit foreign keys such as `order_id`, `store_id`, `rider_id`.

Do not store formatted display strings like `"8.6 min"` or `"₹250"` in metric fields. Return numeric values and let the frontend format them.

---

## 8. Domain model and canonical data contracts

Implement the following logical models. Additional internal fields are allowed, but do not remove or rename these public fields without updating the API contract and both teams.

### 8.1 Order

```json
{
  "id": "uuid",
  "order_code": "ORD-1001",
  "status": "placed",
  "priority": "normal",
  "customer_location": {"latitude": 12.9716, "longitude": 77.5946},
  "delivery_address_label": "Area A",
  "items": [
    {"sku_id": "SKU-MILK-1L", "quantity": 1}
  ],
  "placed_at": "2026-12-06T08:30:00Z",
  "sla_deadline_at": "2026-12-06T08:50:00Z",
  "assigned_store_id": null,
  "assigned_rider_id": null,
  "batch_id": null,
  "route_plan_id": null,
  "predicted_eta_at": null,
  "delivered_at": null,
  "is_simulated": true
}
```

Required order statuses and allowed transitions:

`placed → accepted → picking → ready_for_dispatch → assigned → picked_up → out_for_delivery → delivered`

A valid cancellation path may be supported before delivery. A delayed flag should preferably be derived from SLA state or be an additional explicit status only if documented. Reject impossible transitions (for example, `delivered → assigned`).

### 8.2 OrderItem

- `sku_id: string`
- `quantity: integer > 0`
- Optional descriptive snapshot fields may be included for display; SKU identity and quantity are authoritative.

### 8.3 Store

- `id`
- `store_code`
- `name`
- `location.latitude`
- `location.longitude`
- `status` (`open`, `busy`, `closed`)
- `load_score` or `current_load` with a documented scale
- `load_capacity`
- `created_at`, `updated_at`
- `is_simulated`

### 8.4 InventoryItem

- `id`
- `store_id`
- `sku_id`
- `available_quantity`
- `reserved_quantity`
- `updated_at`

Available-to-promise quantity is `available_quantity - reserved_quantity`, never negative. A store is eligible only if it can fulfil all required items for the selected fulfilment policy. Use a transaction or reservation mechanism to prevent two simultaneous orders consuming the same available stock.

### 8.5 Rider

- `id`
- `rider_code`
- `name` (synthetic riders may use generated labels)
- `status` (`available`, `assigned`, `on_delivery`, `on_break`, `offline`)
- `current_location.latitude`, `current_location.longitude`
- `heading_degrees` (0–360; nullable if unknown)
- `current_order_count`
- `max_order_capacity`
- `on_shift_since`
- `break_due_at` or equivalent configured break state
- `workload_seconds_today`
- `is_simulated`

Use workload and break policy as hard eligibility checks. Do not infer that an on-break/offline rider is available.

### 8.6 GeoGridCell

- `cell_id`
- `grid_x`
- `grid_y`
- `center_latitude`
- `center_longitude`
- `store_ids[]`, `rider_ids[]`, `order_ids[]` or equivalent indexed references

Do not require the frontend to understand internal storage. Frontend may receive a simplified overlay/grid ID for visualization.

### 8.7 DispatchPlan / Assignment / Batch / Route

A dispatch response should make the decision explainable. Include:

- `dispatch_plan_id`
- `created_at`
- `planning_window_seconds`
- `assignments[]`
- For each assignment: `order_ids[]`, `store_id`, `rider_id`, `batch_id`, `route_plan_id`, `predicted_eta_at`, `estimated_delivery_time_seconds`, `estimated_distance_meters`, `decision_reasons[]`
- `unassigned_order_ids[]` and explicit reasons when assignment is not possible
- `is_simulated`

A route plan includes ordered stops, road travel time, total distance and route status. Do not store a route as an ambiguous free-text string.

### 8.8 EtaPrediction

- `order_id`
- `predicted_eta_at`
- `eta_seconds`
- `confidence` or a documented uncertainty range if available
- `model_version`
- `calculated_at`
- `is_simulated`

### 8.9 SimulationScenario / SimulationRun

Scenario config must be persisted as a versioned JSON snapshot. Include:

- `scenario_id`, `name`, `description`
- `random_seed`
- `simulation_day_seconds` or documented simulation calendar range
- `store_count` (minimum 3 for the qualifying benchmark)
- `rider_count` (minimum 30)
- `orders_per_day` (thousands; recommended default 2000)
- `sku_count`
- `demand_profile` / peak windows
- `road_network_source`
- `travel_time_profile`
- `disruptions[]` (rain, rider shortage, store stock-out, demand surge)
- `baseline_policy`
- `optimization_config`

Each `SimulationRun` records scenario config, algorithm version, start/end times, run status, KPI summary and reproducibility metadata. Never overwrite an earlier completed run; create a new run ID.

---

## 9. Geo-Grid spatial indexing — implementation rules

Geo-Grid is a core feature, not a decorative map overlay.

### 9.1 Purpose

Reduce candidate search time by limiting store, rider and order lookups to relevant nearby geographic cells. The index should support quick candidate retrieval while exact route/distance estimates decide among candidates.

### 9.2 Grid definition

- The initial target cell size is **500 m × 500 m**, configurable through `GEO_GRID_CELL_SIZE_METERS`.
- Never divide raw latitude/longitude degrees into “500 m” cells. Project coordinates into a suitable metric coordinate system for the selected city, or use a geospatial indexing library with a documented resolution.
- Keep coordinate conversions centralized in `geo_utils.py` (or equivalent). Do not implement different formulas in frontend/backend.
- Grid cell IDs must be deterministic for the same coordinate and grid configuration.
- Store/rider/order location updates must update cell membership safely.

### 9.3 Candidate lookup

1. Convert the order location into a grid cell.
2. Search that cell and adjacent cells.
3. Expand outward in rings if not enough eligible candidates are found.
4. Apply hard eligibility filters (store open, full SKU availability, rider available, rider capacity and safety limits).
5. Rerank the remaining candidates using exact road ETA when available, or a documented geographic estimate in fallback mode.
6. Return bounded candidate lists with the candidate search radius/cell info for debugging.

Do not assume every nearest-by-coordinate option is reachable fastest by road. Do not return an ineligible store/rider just because it is nearby.

### 9.4 Index implementation

- Create an interface such as `GeoGridIndex` with operations to add, update, remove and search stores/riders/orders.
- Implement an in-memory adapter for local simulation and tests.
- Redis may hold a shared live index/cache when configured; Postgres remains the persistent source of truth.
- If Redis is offline, continue in local in-memory demo mode and mark service health/degraded status; do not silently claim distributed consistency.
- Add tests for cell boundaries, neighboring-cell search, coordinate conversion, moving riders and deterministic membership.

---

## 10. Optimization pipeline and algorithms

All algorithm code lives under `backend/app/optimization/` and is invoked through a service/orchestration layer. Do not put algorithm code in FastAPI route handlers.

### 10.1 End-to-end dispatch pipeline

For every planning cycle:

1. Read eligible unassigned orders and active store/rider state.
2. Read inventory, store workload, rider locations, direction, capacity and shift/break restrictions.
3. Use Geo-Grid to identify nearby candidate stores and riders.
4. Reject options that violate hard constraints.
5. Score eligible stores.
6. Build rider-task assignment costs and allocate riders.
7. Group compatible orders into batches.
8. Calculate road-aware routes and predicted delivery ETAs.
9. Validate the complete dispatch plan against stock, capacity, load, SLA and safe-workload rules.
10. Persist reservations and assignments atomically.
11. Publish plan and status events to the live dashboard.
12. Record decision latency and decision reasons.

### 10.2 Store selection — weighted store scoring

Store scoring should jointly consider:

- Travel time/distance to the customer (lower is better).
- SKU availability / inventory fulfilment (higher is better; hard eligibility first).
- Current store workload / load-capacity ratio (lower is better).
- Expected lateness / SLA risk (lower is better).

Use a configurable weighted objective such as:

`store_cost = w_distance * normalized_travel_time + w_load * normalized_store_load + w_lateness * normalized_sla_risk - w_stock * normalized_stock_coverage`

Alternatively express all terms as costs with consistent direction. Document score range, normalization and tie-breakers. The weights must live in configuration and be returned in simulation metadata. Do not tune weights separately for baseline and optimized runs.

**Hard rule:** A store without the required SKU quantity must not be selected, even if it has the best distance score.

### 10.3 Rider assignment — Hungarian matching

- Use SciPy's Hungarian algorithm for a one-to-one matching between dispatch tasks/batches and eligible rider slots where the matrix model is appropriate.
- Define the cost matrix using estimated pickup/delivery time, rider position, heading/direction compatibility, current load, remaining capacity and SLA risk.
- Apply hard filters before matching: available status, no break/offline status, capacity, shift/workload limit and safety restrictions.
- If a rider can serve multiple orders in one batch, the matched unit is the batch/task, not an individual order.
- If the problem is larger or capacity-constrained in a way that does not fit one-to-one matching, use an explicitly documented OR-Tools or greedy fallback. Do not force Hungarian matching onto an invalid formulation.
- Tie-break deterministically using IDs or stable sort order.

### 10.4 Order batching — savings-based batching

Use savings-based grouping (for example, Clarke–Wright-style savings) for nearby orders where the following conditions are all satisfied:

- Delivery locations are compatible by zone/proximity.
- Store/fulfilment plan is compatible or can be fulfilled without violating the selected policy.
- Rider capacity is not exceeded.
- Per-order and batch SLA constraints remain satisfied.
- Route length and estimated delivery time remain within configurable limits.
- No rider workload/safety rule is violated.

A batch must have a traceable list of member order IDs, stop order, estimated savings, total distance and total time. Never batch only because two orders are geographically close if it causes a late delivery or an overloaded rider.

### 10.5 Route optimization — A* and OSRM

- Use OSRM for real road-network route/time queries when configured and available.
- Use A* over a graph derived from road-network data for graph pathfinding where applicable.
- For multi-stop routing, use OR-Tools VRP/TSP-style optimization as appropriate, with route cost considering travel time, distance and lateness.
- Keep route-provider code behind a `RoutingProvider` interface.
- Fallback order: configured OSRM service → local graph/A* or locally cached road graph → documented simulated road-time model.
- Mark each route with `routing_mode` such as `osrm`, `local_graph`, or `simulated_estimate`.
- Do not silently label straight-line distance as road distance.
- Route planning must respect delivery order precedence, pickup-before-dropoff rules where relevant, rider capacity and SLA.

### 10.6 Objective function

The earlier proposal uses a weighted objective of the form:

`total_cost = w1 * time + w2 * distance + w3 * store_load + w4 * lateness`

Retain this overall idea. Add stock feasibility and rider constraints as hard constraints, not merely penalty terms. Use normalized terms to avoid one unit (for example meters) overwhelming the others. Centralize all weights in a versioned `OptimizationConfig`.

### 10.7 Planning cadence and fallback

- Target a periodic planning/re-optimization window of **20–30 seconds**, configurable by `REOPTIMIZATION_INTERVAL_SECONDS`.
- Also trigger a replan when supported high-priority events occur, such as new unassigned demand, a rider becoming available, a stock-out or a major disruption.
- Use a greedy feasible-assignment fallback if the solver fails or exceeds the planning time budget. The fallback must still enforce all hard constraints.
- Record `solver_status`, `solver_duration_seconds`, `fallback_used` and `fallback_reason`.
- A fallback result must be labelled as fallback, not as an optimal solution.
- The `<2 seconds per order at 500+ concurrent active orders` figure is a benchmark target. Instrument it; do not guarantee it in code comments without measurements.

---

## 11. Adaptive decisions and disruptions

Required simulator disruptions:

1. **Demand surge:** increase orders in selected cells/areas for a configurable time window.
2. **Rain / weather disruption:** add travel-time multipliers to affected edges/zones; do not invent real weather data.
3. **Rider shortage:** mark a configurable share of riders unavailable/offline or reduce active capacity.
4. **Store stock-out:** reduce or zero selected SKU stock at a store.

Expected behavior:

- New demand should enter the order queue and trigger planning.
- A store stock-out should make the store ineligible for affected orders; the system should attempt an alternate eligible store.
- A rider shortage should remove unavailable riders from the eligible pool and re-evaluate feasible dispatch options.
- Rain should change simulated road travel time and cause the route/ETA calculation to refresh.
- Every adaptation should create an event/decision record showing trigger, affected entities and resulting action.

Do not implement silent “magic” changes. Provide a disruption control/panel in the simulator so a reviewer can deliberately trigger each event.

---

## 12. ETA prediction and customer estimate

- Every newly accepted/placed order should receive an ETA estimate based on store selection, picking/dispatch assumptions, rider assignment, road travel time, route order and batch impact.
- Include `predicted_eta_at` and `eta_seconds` in the order response when enough data exists.
- Expose an ETA refresh endpoint for later changes.
- If there is insufficient information, return `null` plus a clear `eta_status` such as `pending`, not a made-up value.
- Store actual delivery time for completed simulated orders so ETA error can be evaluated.
- Calculate ETA MAE in minutes from predicted versus actual delivery timestamp; target <2 minutes in the benchmark.
- Keep a clear distinction between an operational ETA and a customer-facing formatted label.

---

## 13. Simulation engine and fair baseline

This simulator is a core deliverable. It must not be a static dashboard with hard-coded numbers.

### 13.1 Default qualifying scenario

Recommended initial scenario (configurable):

- At least 3 dark stores.
- At least 30 riders.
- 2,000 orders in a simulated day (or a larger configurable workload).
- SKU-level inventory for multiple products.
- City zones and a road graph with non-uniform road travel times.
- Demand peaks during configured windows.
- At least one demand surge and one disruption in a standard demo scenario.

### 13.2 Synthetic data

Generate reproducible:

- Store coordinates, opening state, load capacity and SKU inventory.
- Rider coordinates, status, heading, capacity, shift/workload and break state.
- Orders with item/SKU quantities, customer location, placed time and SLA deadline.
- Road travel times and traffic multipliers.
- Demand patterns and disruptions.

The generator must use the stored random seed. Store the seed and complete config with every run.

### 13.3 Baseline policy

Implement a simple, transparent baseline:

1. Choose the nearest **eligible** store that can fulfil the requested SKUs.
2. Choose the first available **eligible** rider according to a stable FIFO/availability rule.
3. Use a clearly specified simple route policy (nearest-neighbor or the same routing provider where needed for fair travel-time calculation); document the policy.
4. Do not use advanced batching unless the baseline specification explicitly adds it as a separate comparator.

Baseline and optimized policy must share exactly the same simulator, scenario input, inventory, travel-time data, capacity limits, SLA and safety constraints. The baseline must not be deliberately weakened by different data or less favorable constraints.

### 13.4 Comparison methodology

- Run the policies using the same scenario seed and exogenous disruption schedule.
- If simulation is stochastic, use paired seeds and run multiple replications; report sample size and variation.
- Keep algorithm version and config snapshot for each run.
- Show both absolute values and percentage deltas.
- Label results “Simulation” or “Illustrative simulation”; do not imply production validation.
- Save run history rather than overwriting it.

### 13.5 KPI definitions

Use explicit formulas and publish the definitions in `docs/SIMULATION_AND_BENCHMARKS.md`:

- **Average delivery time (minutes):** mean of `delivered_at - placed_at` for delivered orders.
- **On-time / within-SLA rate (%):** delivered orders where `delivered_at <= sla_deadline_at` divided by all eligible completed orders in the stated cohort. Document treatment of undelivered orders.
- **Total distance (km):** sum of actual/simulated road-route distances for completed deliveries.
- **Cost per order (INR):** total modeled operating cost divided by fulfilled orders. Document modeled cost components (distance/fuel, rider time or any selected factors); do not make up hidden cost factors.
- **Orders per rider-hour:** completed orders divided by total active rider-hours in the simulation window.
- **Rider utilization (%):** active delivery/working time divided by available scheduled working time, with breaks and offline periods handled consistently.
- **Delayed orders:** count of orders delivered after SLA, plus any still undelivered past SLA, clearly separated.
- **ETA MAE (minutes):** mean absolute difference between predicted and actual delivery time, for orders with both values.
- **Decision latency:** elapsed wall-clock time for decision/routing compute; report median, p95 and per-order normalization as applicable.

Do not compare a baseline metric and optimized metric calculated from different order cohorts or inconsistent denominators.

---

## 14. Dashboard and frontend behavior

### 14.1 Required screens

1. **Overview dashboard**
   - Active orders, active riders, open/busy stores, average ETA, pending/delayed counts.
   - Live operations map.
   - Dispatch status and batch opportunities.
   - KPI cards and order trend chart.
   - Visible `LIVE`, `SIMULATION` or `DEGRADED` state.
2. **Orders**
   - Order code, item count, status, zone/location, assigned store/rider, batch, ETA, SLA countdown/breach.
   - Filters by status, zone, SLA state and simulation/live state.
3. **Stores / Inventory**
   - Store status, load/capacity, SKU stock availability and stock-out indicators.
4. **Riders**
   - Rider map position, current status, current assignments, capacity and workload/break state.
5. **Live map**
   - Store, rider and order markers; route polylines; Geo-Grid overlay; zone filter; selected entity details.
6. **Simulation**
   - Scenario configuration; run baseline/optimized; add demand surge/rain/rider shortage/stock-out; run progress; run history; seed/config visibility.
7. **Analytics**
   - Baseline versus optimized KPIs, charts and metric definitions; simulation sample count and status.

### 14.2 Live operations visibility

Show, at minimum, orders, store load, rider positions and status, SLA breaches and key indicators. Use WebSockets for live changes and REST for the initial snapshot/recovery.

- On socket disconnect, show a disconnected/stale indicator and attempt reconnect with bounded exponential backoff.
- On reconnect, fetch a fresh REST snapshot before applying new events.
- Do not present old map positions or KPIs as current without a `last_updated_at` timestamp.
- Debounce/throttle high-volume rider location rendering; do not cause unnecessary full-page rerenders.

### 14.3 Visual direction

The earlier proposal deck uses a dark operations-dashboard aesthetic with purple/violet, gold and cyan accents. Preserve this theme in the prototype:

- Dark charcoal/navy background and dark cards.
- Purple/violet for optimization and spatial zones.
- Gold for store/primary action highlights.
- Cyan/teal for riders/live status.
- Clear contrast and legible text; do not copy the cream/red styling of the requirements screenshots into the product UI.

The requirements screenshots define product features, not the final visual theme.

---

## 15. REST API contract — fixed starting point

All routes use `/api/v1`. The backend must expose an OpenAPI document at `/openapi.json` and interactive docs at `/docs` in development. Frontend must derive types from this document or mirror it with contract tests.

### 15.1 Common conventions

- Request/response JSON uses snake_case.
- UUID identifiers are strings.
- Timestamps are ISO 8601 UTC.
- Paginated collection responses use:

```json
{
  "items": [],
  "total": 0,
  "page": 1,
  "page_size": 50
}
```

- Standard error shape:

```json
{
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "The request is invalid.",
    "details": [],
    "request_id": "uuid"
  }
}
```

Do not expose stack traces, SQL errors, API keys or internal secrets in errors.

### 15.2 Endpoints

Implement these contracts. Add fields only when documented.

| Method | Path | Purpose |
|---|---|---|
| `GET` | `/api/v1/health` | Health/readiness and degraded dependency state |
| `GET` | `/api/v1/dashboard/summary` | Dashboard KPI and entity counts |
| `GET` | `/api/v1/orders` | Paginated/filterable orders |
| `POST` | `/api/v1/orders` | Create order and return initial ETA when possible |
| `GET` | `/api/v1/orders/{order_id}` | Order detail and lifecycle |
| `GET` | `/api/v1/orders/{order_id}/eta` | Latest ETA prediction |
| `GET` | `/api/v1/stores` | Store list/status/load |
| `GET` | `/api/v1/stores/{store_id}` | Store detail and inventory summary |
| `GET` | `/api/v1/riders` | Rider list/status/location/workload |
| `GET` | `/api/v1/riders/{rider_id}` | Rider detail and assignments |
| `GET` | `/api/v1/map/operations` | Map snapshot: stores, riders, active orders, routes, grid info |
| `POST` | `/api/v1/dispatch/optimize` | Trigger a dispatch planning cycle |
| `GET` | `/api/v1/dispatch/plans/{dispatch_plan_id}` | Retrieve plan and explainable decisions |
| `POST` | `/api/v1/simulations` | Create/start simulation run from scenario config |
| `GET` | `/api/v1/simulations` | List simulation runs |
| `GET` | `/api/v1/simulations/{run_id}` | Run status/config/results |
| `POST` | `/api/v1/simulations/{run_id}/disruptions` | Inject a supported disruption into an active run |
| `GET` | `/api/v1/simulations/{run_id}/metrics` | KPI snapshots/results |
| `GET` | `/api/v1/analytics/comparison` | Compare baseline and optimized run IDs |

If a route must be changed, update this table and `docs/API_CONTRACT.md` in the same PR.

### 15.3 Order creation example

Request:

```json
{
  "customer_location": {"latitude": 12.9716, "longitude": 77.5946},
  "delivery_address_label": "Area A",
  "items": [
    {"sku_id": "SKU-MILK-1L", "quantity": 1},
    {"sku_id": "SKU-BREAD-01", "quantity": 1}
  ],
  "priority": "normal",
  "is_simulated": true
}
```

Response must include:

- `order` (canonical order response)
- `eta` (prediction object or null)
- `eta_status` (`available`, `pending`, `unavailable`)
- `is_simulated`

The backend owns order ID creation and order status.

### 15.4 Dispatch optimize request example

```json
{
  "mode": "optimized",
  "simulation_run_id": "uuid-or-null",
  "planning_window_seconds": 30,
  "order_ids": []
}
```

`mode` must be a documented enum such as `baseline` or `optimized`. Empty `order_ids` means all currently eligible unassigned orders in the requested scope. Do not allow frontend to send arbitrary internal scoring weights as part of a normal dispatch call; weights live in configuration/scenario settings.

---

## 16. WebSocket contract

Endpoint:

`WS /api/v1/ws/operations`

Every message uses the same envelope:

```json
{
  "event": "order.created",
  "occurred_at": "2026-12-06T08:30:00Z",
  "sequence": 101,
  "data": {}
}
```

Initial event vocabulary:

- `order.created`
- `order.status_updated`
- `order.eta_updated`
- `store.load_updated`
- `store.inventory_updated`
- `rider.location_updated`
- `rider.status_updated`
- `dispatch.plan_created`
- `dispatch.assignment_updated`
- `route.updated`
- `simulation.started`
- `simulation.progress_updated`
- `simulation.disruption_triggered`
- `simulation.metrics_updated`
- `simulation.completed`
- `sla.warning`

Rules:

- Event names use lowercase dot-separated nouns/actions exactly as above.
- Every event has a UTC `occurred_at` and monotonically increasing `sequence` within the chosen stream scope, where feasible.
- The event `data` must use the same snake_case field names as REST schemas.
- Publish only committed state changes; don't broadcast an assignment before its database transaction succeeds.
- Frontend must tolerate duplicate/reordered events and refresh REST state if it detects a sequence gap.
- Do not send credentials or sensitive secrets in WebSocket messages.

---

## 17. Database and persistence rules

Use PostgreSQL as the persistent source of truth.

Suggested tables:

- `orders`
- `order_items`
- `stores`
- `inventory_items`
- `riders`
- `rider_locations` (optional time-series/history table)
- `geo_grid_memberships` (if persistence is useful; index may also be in memory/Redis)
- `dispatch_plans`
- `dispatch_assignments`
- `order_batches`
- `route_plans`
- `route_stops`
- `eta_predictions`
- `simulation_scenarios`
- `simulation_runs`
- `simulation_metrics`
- `disruption_events`

Database rules:

- Use migrations (Alembic) for all schema changes.
- Add indexes for foreign keys, `status`, timestamps, SKU/store lookup and any actual geospatial query path used.
- Use appropriate transaction boundaries for reserving inventory, assigning riders and persisting plans.
- Add unique constraints where duplicates are invalid (for example store+SKU inventory row, scenario/run references as designed).
- Do not store derived totals redundantly unless there is a documented cache/update strategy.
- Store simulation config and algorithm version snapshots with each run.
- Use UTC timestamps.
- Do not use SQLite as the team integration database. SQLite may be used in isolated unit tests only if the test coverage does not mask PostgreSQL-specific behavior.

---

## 18. External integrations and future API keys

The user will provide required API keys later. Until then, implement clear interfaces and safe local modes.

### 18.1 Environment variables

Create `.env.example` with placeholders only:

```dotenv
APP_ENV=development
API_V1_PREFIX=/api/v1
FRONTEND_ORIGIN=http://localhost:5173

DATABASE_URL=postgresql+psycopg://postgres:postgres@localhost:5432/hyperspeed
REDIS_URL=redis://localhost:6379/0

OSRM_BASE_URL=http://localhost:5000
OSRM_ENABLED=false
MAP_TILE_URL=
MAP_ATTRIBUTION=© OpenStreetMap contributors

GEO_GRID_CELL_SIZE_METERS=500
REOPTIMIZATION_INTERVAL_SECONDS=30
SIMULATION_DEFAULT_STORE_COUNT=3
SIMULATION_DEFAULT_RIDER_COUNT=30
SIMULATION_DEFAULT_ORDERS_PER_DAY=2000
SIMULATION_DEFAULT_RANDOM_SEED=42

# Optional integrations — supplied later by the project owner.
GOOGLE_MAPS_API_KEY=
TRAFFIC_PROVIDER_API_KEY=
INVENTORY_PROVIDER_API_KEY=
```

These are suggested names; if the selected provider requires other credentials, add them to `.env.example` with an explanation. Do not put real secrets in this file.

### 18.2 Secrets policy

- `.env` must be in `.gitignore`.
- Commit `.env.example`, never `.env`.
- Read secrets only through environment variables / secret manager.
- Do not echo keys in startup logs, exceptions, screenshots, issue templates or API responses.
- Frontend must never receive private provider keys. If a provider key must be used by the browser, verify it is intentionally public/restricted and document the restrictions; otherwise proxy through backend.
- Do not commit credentials in Copilot prompts, chat logs, source code or test fixtures.

### 18.3 Adapter pattern

Implement provider interfaces, for example:

- `RoutingProvider` → `OsrmRoutingProvider`, `LocalGraphRoutingProvider`, `SimulatedRoutingProvider`.
- `MapTileProvider` / frontend map configuration → configured tile source with attribution.
- `InventoryProvider` → `SyntheticInventoryProvider`, later `ExternalInventoryProvider`.
- `TrafficProvider` → `SimulatedTrafficProvider`, later external source.

Business logic must depend on the interface, not a vendor SDK. When keys are supplied, add an adapter and configuration; do not rewrite the optimization engine.

---

## 19. Testing and quality gates

### 19.1 Backend

- Unit tests for coordinate-to-grid conversion and neighbor search.
- Unit tests for store eligibility and weighted scoring, including stock-outs and load limits.
- Unit tests for rider eligibility, direction/load contribution and hard capacity/break rules.
- Unit tests for Hungarian matching and cases where greedy/OR-Tools fallback is needed.
- Unit tests for batching limits and SLA-safe batching.
- Unit tests for route provider behavior and every fallback mode.
- Unit tests for ETA calculation and ETA MAE.
- Unit tests for valid/invalid order status transitions.
- Integration tests for order creation, inventory reservation, dispatch persistence and WebSocket publication.
- Contract tests against OpenAPI response schemas.
- Reproducibility tests for fixed simulation seeds.
- Performance tests for 500+ concurrent active orders and recorded p50/p95 decision latency.

### 19.2 Frontend

- Unit/component tests for orders, status chips, filters, KPI cards, map overlays and simulation controls.
- API client tests for pagination, error envelope and stale data.
- WebSocket tests for reconnect, duplicate event, out-of-order event and sequence gap handling.
- End-to-end demo flow for creating an order, dispatching, seeing assignment and comparing KPIs.

### 19.3 Tooling

Backend:

- `ruff` for lint/format
- `mypy` or an explicitly selected static type checker
- `pytest`
- Coverage on domain/optimization services

Frontend:

- ESLint
- Prettier
- TypeScript strict typecheck
- Vitest / React Testing Library
- Playwright for one critical end-to-end path where practical

CI should run lint, typecheck, unit tests and contract tests. Do not disable failing tests merely to get a green build.

---

## 20. Performance measurement rules

Measure the actual system, not a simulated display counter.

- Record dispatch compute start/end timestamps and solver/fallback details.
- Benchmark at 500+ concurrent active orders using documented hardware/runtime conditions.
- Report p50, p95 and maximum latency; separately report total time and per-order normalized time.
- Ensure benchmark data includes realistic candidate counts, stores, riders and route matrix calls.
- Avoid counting external provider network latency as solver compute latency without showing the two components separately.
- If OSRM or another service is rate-limited, use batch matrix calls or a local road graph and record which mode was used.
- Keep performance tests reproducible and publish exact command/config/seed in the report.

---

## 21. Development workflow for Copilot

When asked to implement the project after the repository is created, follow this order. Do not attempt to build the whole platform in one unreviewed code dump.

### Phase 0 — Repository reconnaissance

1. List existing files and inspect current code.
2. Identify what's already implemented and what is missing.
3. Copy this spec to repo root as `COPILOT_PROJECT_SPEC.md` if it is not there.
4. Create/update `docs/DECISIONS.md` and `docs/API_CONTRACT.md`.
5. Present a short implementation plan and list dependencies before major changes.

### Phase 1 — Contract and skeleton

1. Establish backend FastAPI app and `/api/v1/health`.
2. Establish the initial Pydantic schemas, enums and OpenAPI contract.
3. Establish frontend React/Vite/TypeScript app and typed API client.
4. Add Docker Compose for Postgres and Redis.
5. Add `.env.example`, `.gitignore`, startup instructions and simple CI.
6. Verify both teams can run their app independently.

### Phase 2 — Core domain and seeded demo

1. Implement database models and migrations.
2. Implement stores, SKU inventory, riders and orders.
3. Implement deterministic synthetic data seed.
4. Implement order lifecycle validation and inventory reservation.
5. Implement REST reads/writes and contract tests.

### Phase 3 — Geo-Grid and optimization

1. Implement Geo-Grid adapter and unit tests.
2. Implement store candidate retrieval and scoring.
3. Implement rider eligibility and matching.
4. Implement order batching.
5. Implement OSRM/local graph route adapter and fallbacks.
6. Implement plan validation, persistence and decision explanations.
7. Add dispatch endpoint and integration tests.

### Phase 4 — Simulation and fair baseline

1. Implement scenario config and seeded generator.
2. Implement baseline strategy exactly as documented.
3. Implement optimized strategy using the same simulator data.
4. Implement disruption injection and adaptive behavior.
5. Implement KPI formulas, run history and comparison endpoint.
6. Add reproducibility and benchmark tests.

### Phase 5 — Dashboard and realtime

1. Implement overview, orders, stores, riders, map, simulation and analytics views.
2. Implement REST snapshot loading.
3. Implement WebSocket event stream and reconnect/resync logic.
4. Add Geo-Grid overlays and route visualization.
5. Add customer ETA presentation.

### Phase 6 — Hardening and demo

1. Run same-seed baseline and optimized comparisons.
2. Run demand surge and disruption demo.
3. Verify safety constraints and stock reservation race cases.
4. Run performance benchmark and report limitations truthfully.
5. Verify every chart is populated from actual saved simulation results.
6. Prepare a reproducible “judge demo” command and short README steps.

---

## 22. Required demo scenario

Create one named default scenario such as `Bengaluru Peak Hour — Demo`. It should be configurable and use synthetic data unless an actual OSM road graph is configured.

The demo should allow a presenter to:

1. Start a seeded simulated day with at least 3 stores, 30 riders and thousands of orders/day.
2. View initial store inventory, rider positions and order density.
3. Place or select an order and see nearby Geo-Grid candidates.
4. Trigger dispatch and inspect why a particular store and rider were selected.
5. Demonstrate at least one batch of compatible nearby orders.
6. Show its route, estimated time and ETA.
7. Inject a demand surge, rain multiplier, rider shortage or store stock-out.
8. Show the system adapting, including a re-optimization event and updated route/ETA where affected.
9. Run baseline and optimized comparisons on matching scenario settings.
10. Show KPIs, cost per order, orders per rider-hour, ETA error and latency with labels and formulas.
11. Save the run ID, seed and config so the exact scenario can be reproduced.

The demo must not depend on the presenter having a paid API key.

---

## 23. Documentation that must stay current

Copilot must create and update these files:

- `README.md`: setup, prerequisites, environment, startup, test and demo commands.
- `docs/API_CONTRACT.md`: every endpoint, request/response example, field/unit, status and WebSocket event.
- `docs/ARCHITECTURE.md`: services, components, data flow, dependency diagram and fallback modes.
- `docs/DATA_DICTIONARY.md`: entity field definitions, units, nullability and enums.
- `docs/ALGORITHM_DESIGN.md`: Geo-Grid, scoring, matching, batching, routes, constraints, fallback and complexity notes.
- `docs/SIMULATION_AND_BENCHMARKS.md`: scenario config, baseline, KPI formulas, seeds, benchmark method and measured results.
- `docs/DECISIONS.md`: technology/architecture choices and rationale.
- `docs/TEAM_WORKFLOW.md`: frontend/backend ownership, API change process, branch/PR rules.

A code change is not complete if the relevant docs and tests are stale.

---

## 24. Copilot response and implementation behavior

When working in this repository, Copilot should:

- First state which part of this specification the current task concerns.
- Inspect relevant files before suggesting edits.
- Make small, reviewable changes rather than regenerating the entire application.
- Show the files changed and explain their impact on the API contract.
- When adding a field, provide its Python type, JSON type, nullability, unit, default and sample value.
- When adding an endpoint, include method, path, request model, response model, error cases, tests and frontend usage example.
- When changing an optimization rule, explain its inputs, constraints, objective, tie-breaks, fallback and tests.
- Preserve backward compatibility unless the user explicitly approves a breaking change.
- Ask before adding a paid vendor, paid service, new key requirement or new infrastructure dependency.
- Never request API keys in source files or commit them. Tell the user exactly which environment variable is needed and where to put it locally.
- Avoid inventing screenshots, KPI results, map traffic, inventory feeds, customer data or production integrations.
- Clearly label any temporary mock/demo behavior.

### Definition of done for any feature

A feature is done only when:

1. It follows the canonical names and units in this document.
2. Its API contract is documented and validated (if it crosses the API boundary).
3. Its business logic is in the correct layer.
4. Errors and fallback behavior are explicit.
5. Tests cover expected and invalid cases.
6. Frontend/backend integration can occur without undocumented assumptions.
7. README/docs are updated where necessary.
8. The local demo still starts successfully.

---

## 25. Final instruction

Treat this document as the project's **master implementation contract**. Build HyperSpeed as a modular, local-first, reproducible quick-commerce optimization prototype. Prioritize a working end-to-end simulator and measurable baseline comparison over decorative screens or premature external integrations. Keep the frontend and backend independent through strict, versioned REST/WebSocket contracts. Preserve the Geo-Grid, weighted store scoring, Hungarian rider matching, savings-based batching, A*/OSRM routing, 20–30 second re-optimization cadence, live operations dashboard, customer ETAs, operational safety constraints and reproducible simulation evaluation described here.

**Do not silently reinterpret requirements. Do not claim target metrics have been achieved before measuring them. Do not make the system depend on API keys that have not yet been provided.**

---

## 26. Additional fixed enums and response shapes

This section removes remaining ambiguity in common payloads. Use these exact wire values unless a versioned contract change is approved.

### 26.1 Enums

```text
OrderStatus:
  placed
  accepted
  picking
  ready_for_dispatch
  assigned
  picked_up
  out_for_delivery
  delivered
  cancelled

OrderPriority:
  low
  normal
  high
  urgent

StoreStatus:
  open
  busy
  closed

RiderStatus:
  available
  assigned
  on_delivery
  on_break
  offline

DispatchMode:
  baseline
  optimized

SimulationRunStatus:
  queued
  running
  completed
  failed
  cancelled

DisruptionType:
  demand_surge
  rain
  rider_shortage
  store_stock_out

RoutingMode:
  osrm
  local_graph
  simulated_estimate

SolverStatus:
  optimal
  feasible
  timeout
  infeasible
  error
  fallback

EtaStatus:
  available
  pending
  unavailable
```

Do not create a second set of frontend-only enum strings. Frontend may provide display labels, but the underlying values must match the API exactly.

### 26.2 Common nested objects

Coordinate:

```json
{"latitude": 12.9716, "longitude": 77.5946}
```

GeoGrid reference:

```json
{"cell_id": "grid-500m-123-456", "grid_x": 123, "grid_y": 456}
```

Decision reason:

```json
{
  "code": "LOWER_TRAVEL_TIME",
  "message": "This store has the lowest eligible road travel time among the evaluated candidates.",
  "value": 420
}
```

A `decision_reasons` array is for explanation, not a replacement for the structured score components.

### 26.3 StoreScore

```json
{
  "store_id": "uuid",
  "is_eligible": true,
  "score": 0.24,
  "estimated_travel_time_seconds": 420,
  "estimated_distance_meters": 2100,
  "stock_coverage_percent": 100,
  "load_ratio_percent": 45,
  "sla_risk_score": 0.12,
  "rejection_reasons": [],
  "decision_reasons": []
}
```

Scores are numeric and unit definitions must be documented. `score` is comparable only within the same `optimization_config_version`; never compare raw scores across different weight versions as if they were the same scale.

### 26.4 RiderAssignment

```json
{
  "rider_id": "uuid",
  "task_id": "uuid",
  "order_ids": ["uuid"],
  "is_eligible": true,
  "estimated_pickup_time_seconds": 180,
  "estimated_delivery_time_seconds": 720,
  "estimated_distance_meters": 2600,
  "capacity_after_assignment": 2,
  "decision_reasons": []
}
```

If a rider is ineligible, expose the rejection reason in diagnostic/optimization output. Do not assign an ineligible rider and then attempt to repair it in the frontend.

### 26.5 RoutePlan

```json
{
  "id": "uuid",
  "store_id": "uuid",
  "rider_id": "uuid",
  "order_ids": ["uuid"],
  "routing_mode": "osrm",
  "stops": [
    {
      "sequence": 1,
      "stop_type": "pickup",
      "order_id": "uuid",
      "location": {"latitude": 12.9716, "longitude": 77.5946},
      "estimated_arrival_at": "2026-12-06T08:35:00Z"
    },
    {
      "sequence": 2,
      "stop_type": "delivery",
      "order_id": "uuid",
      "location": {"latitude": 12.9816, "longitude": 77.6046},
      "estimated_arrival_at": "2026-12-06T08:44:00Z"
    }
  ],
  "total_distance_meters": 2600,
  "total_duration_seconds": 540,
  "solver_status": "feasible",
  "created_at": "2026-12-06T08:30:00Z"
}
```

`stop_type` values are `pickup` and `delivery` for the initial model. If more stop types become necessary, add them centrally and update tests.

### 26.6 DashboardSummaryResponse

```json
{
  "active_order_count": 42,
  "available_rider_count": 6,
  "busy_rider_count": 24,
  "offline_rider_count": 0,
  "open_store_count": 3,
  "average_eta_seconds": 516,
  "delayed_order_count": 2,
  "sla_at_risk_order_count": 4,
  "orders_per_hour": 120,
  "rider_utilization_percent": 78.5,
  "last_updated_at": "2026-12-06T08:30:00Z",
  "data_mode": "simulation"
}
```

These values are example shapes only. Return values from the database/simulator, never copy the example values into production code as fixed KPIs. `data_mode` must be `live`, `simulation` or `degraded`.

### 26.7 MapOperationsResponse

Return arrays named exactly:

- `stores[]`
- `riders[]`
- `orders[]`
- `routes[]`
- `geo_grid_cells[]` (only for the requested visible map region/zoom where feasible)
- `last_updated_at`
- `data_mode`

Each item should use the canonical coordinate object and entity fields already defined. Do not return an entire city's grid memberships for every map refresh; support bounds/viewport filtering and pagination or clustering where needed.

### 26.8 Simulation creation request

```json
{
  "name": "Bengaluru Peak Hour — Demo",
  "random_seed": 42,
  "store_count": 3,
  "rider_count": 30,
  "orders_per_day": 2000,
  "sku_count": 40,
  "scenario_duration_hours": 24,
  "baseline_policy": "nearest_store_first_available_rider",
  "include_demand_surge": true,
  "include_rain_disruption": true,
  "include_rider_shortage": false,
  "include_store_stock_out": true
}
```

The `baseline_policy` wire value above is fixed for the default scenario. If additional baseline variants are added for research, they must be separately named and displayed, not silently substituted.

### 26.9 Baseline naming reconciliation

The original project deck has used “nearest-rule baseline” and, in one place, a nearest-store/nearest-rider description. The newer supplied requirement screenshot explicitly describes a fair baseline such as **nearest store plus first-available rider**. For this implementation, pin the default baseline label and config to:

`nearest_store_first_available_rider`

This avoids mixing two different baselines in one chart. If a nearest-store/nearest-rider variant is later useful, implement it as a second named baseline and show it as a separate comparator with its own config. Never compare a result from one policy while labelling it as the other.
