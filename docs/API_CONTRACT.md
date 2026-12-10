# API contract

This Phase 0 contract records the fixed REST, WebSocket, enum, and response definitions in Sections 15, 16, and 26 of the project specification. All REST operations use `/api/v1`. Phase 1 will expose `/openapi.json` and interactive `/docs` in development. Generate frontend types from OpenAPI or verify mirrored types with contract tests.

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

`mode` uses `DispatchMode` (`baseline` or `optimized`). `simulation_run_id` is a UUID string or null. Empty `order_ids` means all currently eligible unassigned orders in the requested scope. Scoring weights come from server configuration or scenario settings.

### Domain response requirements

- Order reads use the canonical [Order](DATA_DICTIONARY.md#order) fields. Include `predicted_eta_at` and `eta_seconds` when known. If an ETA cannot be calculated, return a null prediction with `eta_status` indicating `pending` or `unavailable`. The ETA read returns the latest prediction.
- Store and rider reads use the canonical [Store](DATA_DICTIONARY.md#store) and [Rider](DATA_DICTIONARY.md#rider) fields. Detail reads include inventory summary or assignments, respectively.
- Dispatch returns a plan with `dispatch_plan_id`, `created_at`, `planning_window_seconds`, `assignments`, `unassigned_order_ids`, reasons for unassigned orders, and `is_simulated`. Each plan assignment includes `order_ids`, `store_id`, `rider_id`, `batch_id`, `route_plan_id`, `predicted_eta_at`, `estimated_delivery_time_seconds`, `estimated_distance_meters`, and `decision_reasons`.
- Simulation reads expose run status, persisted scenario configuration, results, and KPI snapshots as applicable. Disruption injection targets an active run and supports the values in `DisruptionType`. Comparisons use the documented [KPI formulas and cohorts](SIMULATION_AND_BENCHMARKS.md#kpi-definitions).

### Details to confirm with the schemas

Sections 15 and 16 establish the routes and event envelope. Confirm HTTP status mappings, exact filter parameters, endpoint-specific detail envelopes, the disruption request body, and per-event `data` schemas when publishing the API schemas. Apply the common error envelope to invalid input, missing resources, and rejected domain operations.

## WebSocket contract

Connect to `WS /api/v1/ws/operations`.

Every message uses this envelope.

```json
{
  "event": "order.created",
  "occurred_at": "2026-12-06T08:30:00Z",
  "sequence": 101,
  "data": {}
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

### Delivery and recovery

- Event names use lowercase dot-separated nouns/actions exactly as above.
- Every event has a UTC `occurred_at` and monotonically increasing `sequence` within the chosen stream scope, where feasible.
- The event `data` must use the same snake_case field names as REST schemas.
- Publish state changes after the database transaction commits.
- Frontend must tolerate duplicate/reordered events and refresh REST state if it detects a sequence gap.
- Keep credentials and secrets out of event payloads.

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
  "average_eta_seconds": 516,
  "delayed_order_count": 2,
  "sla_at_risk_order_count": 4,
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
