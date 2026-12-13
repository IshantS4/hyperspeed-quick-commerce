# API contract

The [OpenAPI export](openapi.json) defines the REST and WebSocket message schemas, including types, nullability, defaults, and validation rules. The API serves `/openapi.json` and enables interactive `/docs` in development. Generate frontend types with `npm --prefix frontend run generate:api` from the repository root.

## REST contract

### Common conventions

- Request/response JSON uses snake_case.
- UUID identifiers are strings.
- Timestamps are ISO 8601 UTC.

Paginated collection responses use this envelope.

```json
{
  "items": [],
  "total": 0,
  "page": 1,
  "page_size": 50
}
```

Errors use this envelope.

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

Keep internal diagnostics and sensitive values out of API errors.

### Endpoints

| Method | Path | Purpose |
|---|---|---|
| `GET` | `/api/v1/health` | Health/readiness and degraded dependency state |
| `GET` | `/api/v1/dashboard/summary` | Dashboard KPI and entity counts |
| `GET` | `/api/v1/dashboard/trend` | Order placement and on-time completion counts by bucket |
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

Collection endpoints use the pagination envelope. Orders support filtering by status, zone, SLA state, and simulated/live state. Map operations support viewport filtering. The comparison endpoint takes a baseline run ID and an optimized run ID.

Dashboard summary includes `busy_store_count`, `pending_order_count` (active orders without an assigned rider), and `sla_within_order_count` (active orders within SLA). The active SLA breakdown also uses `sla_at_risk_order_count` and `delayed_order_count`.

Dashboard trend accepts `window=6h|24h|7d` (default `24h`) and returns `points`, `last_updated_at`, and `data_mode`. Buckets start on UTC hour boundaries for hourly ranges and UTC day boundaries for `7d`. Each point contains `bucket_at`, `order_count` for orders placed in that bucket, and `within_sla_order_count` for the subset delivered by their SLA deadline. The current bucket is partial. Empty buckets contain zero counts. A range containing simulated orders is labeled `simulation`.

### Order creation example

Example request.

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

The response contains these fields.

- `order` (canonical order response)
- `eta` (prediction object or null)
- `eta_status` (`available`, `pending`, `unavailable`)
- `is_simulated`

The backend creates the order ID and sets the initial status. This example shows an order waiting for an ETA.

```json
{
  "order": {
    "id": "5c347d8a-6ad1-463b-8f85-648d46eae4b1",
    "order_code": "ORD-1001",
    "status": "placed",
    "priority": "normal",
    "customer_location": {"latitude": 12.9716, "longitude": 77.5946},
    "delivery_address_label": "Area A",
    "items": [
      {"sku_id": "SKU-MILK-1L", "quantity": 1},
      {"sku_id": "SKU-BREAD-01", "quantity": 1}
    ],
    "placed_at": "2026-12-06T08:30:00Z",
    "sla_deadline_at": "2026-12-06T08:50:00Z",
    "assigned_store_id": null,
    "assigned_rider_id": null,
    "batch_id": null,
    "route_plan_id": null,
    "predicted_eta_at": null,
    "eta_seconds": null,
    "eta_status": "pending",
    "delivered_at": null,
    "is_simulated": true
  },
  "eta": null,
  "eta_status": "pending",
  "is_simulated": true
}
```

### Dispatch optimize request example

```json
{
  "mode": "optimized",
  "simulation_run_id": null,
  "planning_window_seconds": 30,
  "order_ids": []
}
```

`mode` uses `DispatchMode` (`baseline` or `optimized`). `simulation_run_id` is a UUID string or null. Empty `order_ids` means all currently eligible unassigned orders in the requested scope. An omitted or null planning window uses `REOPTIMIZATION_INTERVAL_SECONDS`. Scoring weights come from server configuration or scenario settings.

### Domain response requirements

- Order reads use the canonical [Order](DATA_DICTIONARY.md#order) fields. Include `predicted_eta_at` and `eta_seconds` when known. If an ETA cannot be calculated, return a null prediction with `eta_status` indicating `pending` or `unavailable`. The ETA read returns the latest prediction.
- Store and rider reads use the canonical [Store](DATA_DICTIONARY.md#store) and [Rider](DATA_DICTIONARY.md#rider) fields. Detail reads include inventory summary or assignments, respectively.
- Dispatch returns a plan with `dispatch_plan_id`, `created_at`, `planning_window_seconds`, `assignments`, `unassigned_order_ids`, reasons for unassigned orders, and `is_simulated`. Each plan assignment includes `order_ids`, `store_id`, `rider_id`, `batch_id`, `route_plan_id`, `predicted_eta_at`, `estimated_delivery_time_seconds`, `estimated_distance_meters`, and `decision_reasons`.
- Simulation reads expose run status, persisted scenario configuration, results, and KPI snapshots as applicable. Disruption injection targets an active run and supports the values in `DisruptionType`. Comparisons use the documented [KPI formulas and cohorts](SIMULATION_AND_BENCHMARKS.md#kpi-definitions).

### Readiness and request parameters

Health returns HTTP 200 and a snapshot of the most recent probe results. PostgreSQL must accept a connection and execute `SELECT 1`, Redis must answer `PING`, and enabled OSRM must return an `Ok` response with a waypoint from its nearest-road service. The dependency status values are `available`, `unavailable`, and `disabled` (OSRM only). The overall status is `degraded` when a required or enabled service is unavailable. `ready` is true when PostgreSQL is available. A readiness consumer must inspect the body.

```json
{
  "status": "degraded",
  "ready": false,
  "dependencies": {
    "postgres": "unavailable",
    "redis": "available",
    "osrm": "disabled"
  }
}
```

Operations data, dispatch plans and simulation results are persisted in PostgreSQL. Analytics compares saved simulation runs. Invalid inputs yield HTTP 422 with `VALIDATION_ERROR`. Missing resource reads and unknown simulation run IDs yield HTTP 404 with `NOT_FOUND`. Unexpected errors use HTTP 500 with `INTERNAL_SERVER_ERROR`. Each validation detail contains a `location` array of field names or indices and a machine-readable `type`.

| Operation | Request schema or parameters | Success response in OpenAPI |
|---|---|---|
| Health | — | 200 `HealthResponse` |
| Dashboard | — | 200 `DashboardSummaryResponse` |
| List orders | `page`, `page_size`, `status`, `zone`, `sla_state`, `is_simulated` | 200 paginated `Order` |
| Create order | `OrderCreateRequest` | 201 `OrderCreateResponse` |
| Order detail | `order_id` | 200 `Order` |
| Order ETA | `order_id` | 200 `OrderEtaResponse` |
| List stores | `page`, `page_size`, `status` | 200 paginated `Store` |
| Store detail | `store_id` | 200 `StoreDetailResponse` with `inventory` |
| List riders | `page`, `page_size`, `status` | 200 paginated `Rider` |
| Rider detail | `rider_id` | 200 `RiderDetailResponse` with `assignments` |
| Map snapshot | `south`, `west`, `north`, `east`, `zoom` | 200 `MapOperationsResponse` |
| Optimize dispatch | `DispatchOptimizeRequest` | 200 `DispatchPlan` |
| Dispatch plan detail | `dispatch_plan_id` | 200 `DispatchPlan` |
| Create simulation | `SimulationCreateRequest` and optional `mode` query parameter | 202 `SimulationRun` |
| List simulations | `page`, `page_size`, `status` | 200 paginated `SimulationRun` |
| Simulation detail | `run_id` | 200 `SimulationRun` |
| Inject disruption | `run_id` and `DisruptionRequest` | 201 `DisruptionEvent` |
| Simulation metrics | `run_id`, `page`, `page_size` | 200 paginated `KpiSnapshot` |
| Analytics comparison | `baseline_run_id`, `optimized_run_id` | 200 `AnalyticsComparisonResponse` |

Pagination starts at page 1 and defaults to 50 items per page with a maximum of 100. Orders sort by newest placement first, with the order ID as a tie-breaker. Stores and riders sort by display code. Order `zone` matches `delivery_address_label` case-insensitively.

Order creation combines repeated SKU entries by summing their integer quantities, with a maximum of 2,147,483,647 per SKU. New orders start at `placed` with a server-calculated SLA deadline and a null ETA with `eta_status: pending`. Stock is reserved when an order is accepted at a specific store. ETA reads use the latest saved prediction. Terminal orders without a prediction report `unavailable`.

For active orders, `breached` means the deadline has passed. `at_risk` means the deadline is still open and either within `SLA_AT_RISK_WINDOW_SECONDS` (300 seconds by default) or earlier than the latest predicted arrival. The remaining active orders are `within_sla`. Delivered orders are classified by actual delivery time. Cancelled orders are excluded from SLA-filtered results.

Supply all four map bounds together when using a viewport. Points on a boundary are included, and `west > east` crosses the antimeridian. The map returns active orders and their saved routes, scoped to routes with at least one stop in the viewport when bounds are supplied. The `geo_grid_cells` array contains occupied cells for the returned stores, riders and active orders. Each cell includes its canonical ID and membership, `cell_size_meters`, and geographic `southwest` and `northeast` corners as Coordinate objects. A cell can extend beyond the requested viewport.

Dashboard `orders_per_hour` counts placements over the preceding hour, `delayed_order_count` counts active orders past SLA, and `average_eta_seconds` averages remaining time for active orders with forecasts, floored at zero per order. `rider_utilization_percent` is the share of non-offline riders whose recorded status is `assigned` or `on_delivery`, and is null when no riders are online. Dashboard and map snapshots that include demo records report `data_mode: simulation`.

Simulation `mode` defaults to `optimized`. Omitted or null numeric simulation settings are reserved for the corresponding `SIMULATION_DEFAULT_*` server settings. Disruption requests require `disruption_type`, with optional `duration_seconds`, `multiplier`, `affected_entity_ids`, `sku_ids`, and `cell_ids`. Store `current_load` and `load_capacity` both count orders. ETA `confidence` is a unitless 0–1 value when available.

### Simulation runs and comparisons

`POST /arena/benchmark` randomly selects a seed for each of two demo matchups from a pool of measured HyperSpeed wins. Clients can pass `previous_surge_seed` and `previous_pressure_seed` as optional query parameters to exclude the last pair. Each matchup reruns the same demand, roads, stock, rider capacity, and disruptions under the nearest-store/first-available-rider baseline and the HyperSpeed policy. Arena checks the on-time result again and tries another seed if needed. It returns `503` if no candidate in either matchup yields a HyperSpeed win. The response includes the selected seeds, a shared synthetic road map, policy-specific rider legs and decision events, snapshots every 30 simulated seconds, observed results, and the matched-delivery comparison. Gross sales count only delivered baskets at fixed synthetic INR prices. Stock and capacity diversions count completed orders assigned to a different store while the store with the shortest road travel time lacked sufficient inventory or was at its picking limit, respectively. The categories can overlap. Arena creates no simulation runs, writes no operational records, and emits no operations events. The baseline models a dispatch policy and the selected demo workloads illustrate measured wins.

Apply migrations through `0004` and regenerate API types when upgrading. Creation returns `202` with a new queued run ID. Poll run detail for status and inspect its saved configuration, seed, disruption history, and representative dispatch. List runs by newest creation first. Metrics are paginated in chronological order. A queued run has no metrics. Legacy rows without a Phase 4 config snapshot return a null scenario. All results describe synthetic operations.

The creation body accepts optional `demand_profile` windows and `scheduled_disruptions` with `starts_at_seconds` measured from the start of the simulated day. An explicit empty list disables the corresponding schedule. Optional `simulation_seconds_per_wall_second` paces the run for interactive injection and accepts rates from 1 to 86,400 simulated seconds per wall second.

`GET /api/v1/simulations/{run_id}/operations` includes `rider_road_legs`, keyed by rider ID. Each entry contains a stable `leg_id`, the TomTom road `geometry` for that leg, and `progress_percent` along it. Empty geometry means the leg has no verified road path. This field supports map playback, while `routes` continues to describe the dispatch plan. Paced runs use the backend TomTom key for playback.

Three-store simulations created under the service-area policy include `service_areas` in this snapshot. Each area has a `store_id`, polygon `rings` (a closed exterior followed by any closed interior rings), and the `order_ids` of its active orders, including orders awaiting assignment. Both dispatch modes restrict an order to the store for its area. Orders stay pending while their store is ineligible, subject to the normal SLA deadline. Earlier runs and scenarios with other store counts return an empty array. The polygons use road blocks from [OpenFreeMap and OpenMapTiles](https://openfreemap.org/) with data from [OpenStreetMap contributors](https://www.openstreetmap.org/copyright). The derived boundary data in bengaluru_service_areas.json is distributed under the Open Database License (ODbL).

Send `preset: "simulation_2"` on simulation creation to launch the separate, fixed 20-order overflow scenario. It uses three farther-apart Bengaluru dark stores, six riders, dedicated service areas, and fixed stock and load conditions. Dispatch checks the nearest store first. If it cannot fulfill the order, dispatch can select the next eligible store even across area boundaries. It still checks stock, store load, rider availability, routes, and the SLA. This preset does not accept demand surges. The default preset keeps strict area ownership.

Simulation 2 exposes `dispatch_alerts` in the orders and map operations snapshots. Order alerts report confirmed alternate assignments and the original store's blocking reason. Map operations also expose rider overload alerts scoped to the affected store. Alerts and order snapshots share the worker's in-memory lifetime.

Simulation 2 order snapshots include `sku_names` and `rider_names` for display. Map operations include `sku_names` and `store_inventory`, which maps each store ID to the live available quantity for each product it carries. A missing SKU key means the store does not carry the product. A zero quantity means it is out of stock. Dispatch alerts include the store names, order code when applicable, and a `stock_shortfalls` list with product names and requested and available quantities at the time of the decision. Overload alerts list the riders who were at capacity. These additions preserve existing alert IDs, reason codes and SKU IDs.

New Simulation 2 runs carry 48 catalog products across the network, with 42 products at each store. The preset spreads its 20 arrivals across roughly 86 minutes of simulated time. Simulation operations return both `initial_store_inventory` and live `store_inventory`. Completed and stopped runs save their final inventory, which the operations endpoint can serve after a worker restart. Available inventory decreases when a store accepts an order. An inventory transition from a positive available quantity to zero emits a `stock_out` alert with the store, SKU, and product name as soon as the transition happens. A later order that needs the product emits the existing `order_reassigned` alert when another stocked store accepts it. Simulation order, rider, alert and ETA timestamps use the actual run start plus simulated elapsed time and are serialized in UTC for display in IST.

`GET /simulations/{run_id}/analytics` returns the run and its operational summary, including live order counts, time buckets, delivery performance, and dark store attribution. A final summary is saved for each new completed or stopped run. Previously saved runs retain their recorded KPIs and metric history, with a null operational summary when one was never captured. For Simulation 2, simulated gross sales are the fixed demo SKU prices multiplied by quantities on delivered orders. The values are in INR and exclude fees, discounts, and taxes. Unpriced runs return null sales values.

`GET /map/simulation-history` returns the last completed or stopped simulation with recorded progress. The optional `run_id` selects a specific run. With `prefer_running=true`, the running simulation takes precedence over saved history. The response includes the simulation's dark stores and service-area boundaries, plus saved demand cells weighted by every order placed at a customer location, regardless of its final status. The server saves demand counts with new run summaries and reconstructs demand for compatible older runs from the saved seed, elapsed time, and applied demand surges. The running simulation publishes its cumulative `demand_cells` through `GET /simulations/{run_id}/operations`. Counts start empty for each run. Without an eligible run the unfiltered response is null.

`GET /simulations/{run_id}/comparison` returns the latest completed opposite-policy match for the selected run, or null when no eligible match exists. It uses the same version, workload, and disruption checks as the explicit baseline and optimized comparison endpoint. Simulation 2 reports overflow outcomes in its run analytics because both modes use the same overflow dispatch policy.

The paginated `GET /api/v1/simulations/{run_id}/orders` feed includes active, delivered, and cancelled orders, newest first. It accepts `order_id`, `status`, `zone`, and `sla_state` filters and returns `simulation_time` for SLA countdowns. The running worker holds this activity in memory and returns HTTP 404 when the snapshot is unavailable. The operations map snapshot continues to include active orders only. During paced runs the run detail response exposes `live_metrics` for current order and rider counts and delivery KPIs. Saved metrics remain available at their existing checkpoint cadence. Fleet counts distinguish available, busy, on-break, and offline riders. The capacity percentage is the share of available-or-busy riders who are busy.

`POST /api/v1/simulations/{run_id}/stop` stops a queued or running run and returns its detail with status `cancelled`. Repeating the request for that run is safe. Completed and failed runs return `409`. A stopped run retains its last processed time, order snapshot, and partial KPI checkpoint. The worker finishes saving that checkpoint before starting the next run.

Disruption entity IDs are the seeded store/rider IDs in the scenario. Geo-Grid cell IDs use the configured grid size. Live injection returns `201` with the persisted trigger and its simulation timestamp. The application and its affected orders/routes are recorded during execution. Run detail exposes both scheduled and live adaptations. Requests for an inactive run return `409`, and incompatible disruption scopes return `422`.

For `demand_surge` and `rain`, use `cell_ids` for zone scope. For `rider_shortage` and `store_stock_out`, use `affected_entity_ids`. Set `sku_ids` to restrict a stock-out. Multipliers mean a demand factor (1–5), travel-time factor (1–3), share of targeted riders unavailable (0–1), or share of targeted stock remaining available (0–1), respectively. By default an untargeted shortage selects 30% of the roster and a targeted shortage applies to all specified riders. An untargeted stock-out affects the first store and first three SKUs in the seed. Run detail returns temporary restrictions, dispatch responses and affected entity IDs. Order and route ID previews in adaptations are capped at 25 entries.

Comparison requires completed baseline and optimized runs that share the same inputs, including seed, effective configuration and exogenous disruption schedule. Incompatible or unfinished pairs return `409`. The response includes both run-level KPI snapshots and `(optimized - baseline) / baseline × 100` for each numeric KPI. Use `matched_deliveries` to compare average delivery time, within-SLA rate and ETA MAE on the same completed order IDs. It includes the shared delivered and forecast sample sizes and the corresponding deltas. Older completed runs without saved order outcomes have a null matched-deliveries section. A zero or unavailable denominator produces `null`. Missing run IDs return `404`.

From the frontend, call `apiClient.GET('/api/v1/health')` for service status or `apiClient.GET('/api/v1/orders', { params: { query: { page: 1, status: 'placed' } } })` to retrieve the first page of placed orders.

### Dispatch planning and retrieval

Call `POST /api/v1/dispatch/optimize` with a `DispatchOptimizeRequest`. For example:

```json
{
  "mode": "optimized",
  "simulation_run_id": null,
  "planning_window_seconds": 30,
  "order_ids": []
}
```

An empty `order_ids` array selects unassigned orders in `placed`, `accepted`, `picking`, or `ready_for_dispatch` in scope. With a run ID, selection is limited to simulated orders linked to that run. Without a run ID, selection covers orders without a run. Stores and riders are matched within the order's live or simulated data mode. In an explicit list, duplicate IDs are evaluated once. Unknown, out-of-scope and ineligible orders appear in `unassigned_orders` with reason codes. The planning window defaults to `REOPTIMIZATION_INTERVAL_SECONDS` and describes the cycle cadence. Solver timeout is a separate backend setting.

`optimized` uses weighted store scoring, savings-based batching and rider matching. `baseline` uses the nearest eligible store by routed distance and the first feasible rider by shift start and ID within the candidate search, with single-order routes. Placed orders get a stock reservation. Accepted, picking, and ready orders use their existing reservations. A successful call returns HTTP 200 with the persisted `DispatchPlan`, including cycles with unassigned orders and empty cycles. Read it back with `GET /api/v1/dispatch/plans/{dispatch_plan_id}`. Saved route stops and `routing_mode` are available in the map snapshot. The assignment ETA is the final batch delivery timestamp. Fetch each order's ETA from `GET /api/v1/orders/{order_id}/eta`.

Phase 3 adds the nullable `diagnostics` object to `DispatchPlan`. Earlier saved plans can return null. Newly saved plans include these fields:

| Field | Python / JSON type | Example |
| --- | --- | --- |
| `mode` | `DispatchMode` / string | `optimized` |
| `optimization_config_version` | `str` / string | `"1"` |
| `solver_status` | `SolverStatus` / string | `fallback` |
| `solver_duration_seconds` | nonnegative `float` / number, seconds | `0.001` |
| `fallback_used` | `bool` / boolean | `true` |
| `fallback_reason` | `str \| None` / string or null | `insufficient_feasible_rider_slots` |
| `decision_latency_seconds` | nonnegative `float` / number, seconds | `0.04` |
| `geo_grid_status` | `HealthStatus` / string | `degraded` |

`optimal` describes the one-to-one rider assignment matrix. Multi-stop route solver status is recorded on each `RoutePlan`.

For typed clients, call `apiClient.POST('/api/v1/dispatch/optimize', { body: { mode: 'optimized', order_ids } })`. Apply migration `0002` and regenerate TypeScript API types when upgrading.

## WebSocket contract

Connect to `WS /api/v1/ws/operations` for committed order, fleet, dispatch, simulation and SLA updates. Fetch the corresponding REST resource using the IDs in the event data. Sequence numbers start at 1 per connection. On reconnect, refresh the REST state to recover missed updates. The server closes with code 1013 if the PostgreSQL notification feed is unavailable or the connection cannot keep up.

Every message uses this envelope.

```json
{
  "event": "order.created",
  "occurred_at": "2026-12-06T08:30:00Z",
  "sequence": 101,
  "data": {"order_id": "d9542771-df09-49b5-b5e2-0f1c2b7dd281"}
}
```

The initial event vocabulary is fixed.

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

### Event data

| Event | Required `data` fields | Optional fields |
|---|---|---|
| `order.created` | `order_id` | |
| `order.status_updated` | `order_id`, `status` | |
| `order.eta_updated` | `order_id` | `run_id` |
| `store.load_updated` | `store_id` | `current_load`, `dispatch_plan_id` |
| `store.inventory_updated` | `store_id` | `dispatch_plan_id` |
| `rider.location_updated` | `rider_id`, `location`, `heading_degrees`, `recorded_at` | |
| `rider.status_updated` | `rider_id`, `status` | |
| `dispatch.plan_created` | `dispatch_plan_id` | |
| `dispatch.assignment_updated` | `dispatch_plan_id`, `store_id`, `rider_id`, `route_plan_id` | |
| `route.updated` | `route_plan_id` | `run_id` |
| `simulation.started`, `simulation.completed` | `run_id`, `status` | |
| `simulation.progress_updated` | `run_id`, `progress_percent`, `elapsed_seconds` | |
| `simulation.disruption_triggered` | `run_id`, `id`, `disruption_type`, `trigger` | |
| `simulation.metrics_updated` | `run_id`, `recorded_at` | |
| `sla.warning` | `order_id`, `sla_state`, `sla_deadline_at` | |

Each event's `data` schema is referenced under `x-websocket.event_data` in the OpenAPI export. The SLA monitor checks committed active orders about every five seconds and emits a warning when an order enters `at_risk` or `breached`. It can re-emit current warnings after a backend restart.

### Delivery and recovery

PostgreSQL releases queued events on commit. Redis pub/sub distributes committed events. A backend process broadcasts committed events to its own connections when Redis is unavailable. The stream resumes Redis delivery when it reconnects. Every event has a UTC `occurred_at` and an increasing per-connection `sequence`. The server accepts only the documented event fields. Simulation disruption events identify the disruption with `data.id`, matching the REST `DisruptionEvent.id`.

Load a REST snapshot on startup and after reconnect before applying fresh events. Show stale state during disconnection and retry with bounded exponential backoff.

## Fixed wire values and shapes

### Enums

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

The frontend may display friendly labels while preserving these exact values.

### Common nested objects

Coordinates use numeric decimal degrees.

```json
{"latitude": 12.9716, "longitude": 77.5946}
```

A Geo-Grid reference identifies a cell in projected grid coordinates.

```json
{"cell_id": "grid-500m-123-456", "grid_x": 123, "grid_y": 456}
```

A decision reason may carry a numeric value whose meaning follows the reason code.

```json
{
  "code": "LOWER_TRAVEL_TIME",
  "message": "This store has the lowest eligible road travel time among the evaluated candidates.",
  "value": 420
}
```

Use `decision_reasons` to explain the structured score components.

### StoreScore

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

`score` and `sla_risk_score` are unitless. Document normalization and compare raw scores only within the same `optimization_config_version`. Coverage and load ratios use the 0–100 percentage scale.

### RiderAssignment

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

`capacity_after_assignment` counts remaining order slots. Expose rider rejection reasons in diagnostic output and assign only eligible riders.

### RoutePlan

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

### DashboardSummaryResponse

```json
{
  "active_order_count": 42,
  "available_rider_count": 6,
  "busy_rider_count": 24,
  "offline_rider_count": 0,
  "open_store_count": 3,
  "busy_store_count": 0,
  "pending_order_count": 8,
  "average_eta_seconds": 516,
  "delayed_order_count": 2,
  "sla_at_risk_order_count": 4,
  "sla_within_order_count": 36,
  "orders_per_hour": 120,
  "rider_utilization_percent": 78.5,
  "last_updated_at": "2026-12-06T08:30:00Z",
  "data_mode": "simulation"
}
```

These values illustrate the response shape. Populate the response from measured database or simulator results. `data_mode` must be `live`, `simulation` or `degraded`.

### MapOperationsResponse

An empty map snapshot has this shape.

```json
{
  "stores": [],
  "riders": [],
  "orders": [],
  "routes": [],
  "geo_grid_cells": [],
  "last_updated_at": "2026-12-06T08:30:00Z",
  "data_mode": "simulation"
}
```

Where feasible, scope `geo_grid_cells` to the requested visible region and zoom. `data_mode` uses the same values as the dashboard summary.

Each item should use the canonical coordinate object and entity fields already defined. Use viewport filtering and pagination or clustering where needed to bound snapshot size.

### Simulation creation request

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

The `baseline_policy` wire value above is fixed for the default scenario. Give each additional research baseline its own label.

### Baseline policy

The fixed default wire value is `nearest_store_first_available_rider`. It chooses the nearest eligible store and then the first available eligible rider in stable availability order. Any additional research baseline needs its own name and configuration.
