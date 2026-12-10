# Data dictionary

The canonical vocabulary and fields come from Sections 7 and 8. Wire values and fixed examples are in the [API contract](API_CONTRACT.md#fixed-wire-values-and-shapes). Where the specification leaves type details or nullability open, finalize them in the Pydantic schemas and publish them with the contract.

## Shared formats

| Concept | Representation |
|---|---|
| Entity IDs and foreign keys | UUID strings. `sku_id`, display codes, and Geo-Grid `cell_id` have their own string formats. |
| Location | Numeric `latitude` and `longitude`, in decimal degrees. |
| Timestamp | UTC ISO 8601 string. |
| Distance, duration, speed | Numeric `_meters`, `_seconds`, and `_meters_per_second`. |
| Currency | Decimal/NUMERIC in PostgreSQL. JSON numbers use the `_inr` suffix. |
| Percentage | JSON number using the `_percent` suffix and a 0–100 scale. |
| Origin | Boolean `is_simulated` on the canonical entities that expose it. |

## Order

| Field | Meaning |
|---|---|
| `id`, `order_code` | UUID and human-readable order reference. |
| `status`, `priority` | `OrderStatus` and `OrderPriority`. |
| `customer_location`, `delivery_address_label` | Coordinate object and display address label. |
| `items` | Array of `OrderItem` records. |
| `placed_at`, `sla_deadline_at` | Placement time and promised delivery deadline. |
| `assigned_store_id`, `assigned_rider_id`, `batch_id`, `route_plan_id` | Nullable UUID links set when applicable. |
| `predicted_eta_at`, `delivered_at` | Nullable timestamps for forecast and actual delivery. |
| `is_simulated` | Simulation origin flag. |

The normal lifecycle is `placed → accepted → picking → ready_for_dispatch → assigned → picked_up → out_for_delivery → delivered`. A supported pre-delivery cancellation can transition to `cancelled`. Derive a delay flag from SLA state.

## OrderItem

`sku_id` is a string and `quantity` is an integer greater than zero. Optional descriptive snapshots may be used for display.

## Store

`id`, `store_code`, and `name` identify a store. `location` is a coordinate object and `status` is a `StoreStatus`. Track `load_capacity` and either `load_score` or `current_load` with a documented scale. Include `created_at`, `updated_at`, and `is_simulated`.

## InventoryItem

`id`, `store_id`, and `sku_id` identify a store SKU record. `available_quantity` and `reserved_quantity` are nonnegative SKU counts and `updated_at` is a timestamp. Available-to-promise quantity equals `available_quantity - reserved_quantity`. PostgreSQL enforces the nonnegative balance and uniqueness of `store_id` with `sku_id`. Acceptance reserves the order quantities and increments store load in one transaction. Pickup consumes the reservation and releases the load. Cancellation before pickup releases reserved units and store load.

## Rider

`id`, `rider_code`, and `name` identify the rider. `status` is a `RiderStatus`. `current_location` is a coordinate object, and `heading_degrees` is numeric from 0 through 360 or null when unknown. `current_order_count` and `max_order_capacity` count orders. `on_shift_since` and `break_due_at` (or an equivalent break state) describe shift and break timing. `workload_seconds_today` tracks accrued workload. `is_simulated` indicates origin. `RiderLocation` may be persisted for location history.

## GeoGridCell

`cell_id` is deterministic for the grid configuration. `grid_x` and `grid_y` are integer metric-grid indices. `center_latitude` and `center_longitude` locate the center in decimal degrees. The index can track `store_ids`, `rider_ids`, and `order_ids` internally.

## Dispatch and ETA

- `DispatchCandidate` is a nearby candidate considered by the backend. `StoreScore` and `RiderAssignment` expose structured estimates, eligibility, and diagnostics.
- `OrderBatch` records estimated savings, distance and time. Its dispatch assignment holds the member order IDs and references the `RoutePlan`, which holds the ordered `RouteStop` entries, routing mode and solver status.
- `DispatchPlan.diagnostics` records the optimization config version, solver and fallback metadata, latency, and Geo-Grid status. Stored plans from before migration `0002` can have null diagnostics.
- `EtaPrediction` carries `order_id`, `predicted_eta_at`, `eta_seconds`, `model_version`, `calculated_at`, and `is_simulated`, plus `confidence` or a documented uncertainty range if available. Pending or unavailable predictions use a null prediction with an `EtaStatus`.

## Simulation

- `SimulationScenario` persists a versioned config snapshot with `scenario_id`, `name`, `description`, `random_seed`, `simulation_day_seconds` or calendar range, `store_count`, `rider_count`, `orders_per_day`, `sku_count`, `demand_profile`, `road_network_source`, `travel_time_profile`, `disruptions`, `baseline_policy`, and `optimization_config`.
- `SimulationRun` records its scenario snapshot, seed, algorithm version, elapsed simulation time, wall-clock start/end times, status and representative dispatch. New runs receive new IDs. Completed run rows store delivered-order outcomes keyed by seeded order ID for matched-delivery analytics.
- `KpiSnapshot` records computed measurements at checkpoints. Its `recorded_at` is simulated UTC time. The API includes minute and kilometer equivalents while the database retains seconds and meters.
- `DisruptionEvent` records the simulated trigger time and the requested restrictions. Its adaptations record the resulting actions, affected entities and the simulated times at which those changes occurred.
