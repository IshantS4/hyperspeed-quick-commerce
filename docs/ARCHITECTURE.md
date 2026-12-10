# Architecture

## Components and dependency flow

```mermaid
flowchart LR
    UI["React operations UI"] -->|"REST requests and snapshots"| API["FastAPI and Pydantic"]
    RT["FastAPI WebSocket"] -->|"Committed operations events"| UI
    API --> SVC["Backend application services"]
    SVC --> DOMAIN["Domain constraints and dispatch optimization"]
    SVC --> SIM["Simulation and KPI aggregation"]
    SIM -->|"Shared domain rules"| DOMAIN
    DOMAIN --> GRID["Geo-Grid index"]
    DOMAIN --> ROUTES["RoutingProvider"]
    SVC --> REPO["Repositories and SQLAlchemy"]
    REPO --> PG["PostgreSQL"]
    SVC -->|"After commit"| EVENTS["Realtime publisher"]
    EVENTS --> RT
    EVENTS -.-> REDIS["Optional Redis cache and pub/sub"]
    GRID -.-> REDIS
```

FastAPI handles request validation and response serialization. Application services orchestrate order creation, assignment, ETA, simulation, and reads. Domain services enforce constraints and compute dispatch decisions. Repositories manage SQLAlchemy persistence and Alembic migrations. Use inventory, order, and rider checks in the same transaction that commits a plan so concurrent requests cannot double-reserve stock or over-allocate riders.

The frontend loads versioned REST snapshots, renders decisions and KPIs, and sends user intent. It refreshes snapshots on WebSocket reconnect or sequence gaps and marks stale data while disconnected. Route overlays use backend geometry when available.

## Local operation and fallbacks

- Routing calls use `RoutingProvider`. Try OSRM when enabled, then a local or cached road graph with A*, then the documented simulated road-time model. Expose the actual `routing_mode`.
- If Redis is unavailable, an in-memory Geo-Grid supports local demo operation. Report the dependency degradation and scope in health and operational state.
- Without a live feed, show the relevant `simulation` or `degraded` mode and last update time. Use an offline basemap or tile-free overlays when tiles are unavailable. Preserve provider attribution when serving tiles.
- Inventory and traffic adapters use synthetic data in the local simulator. Keep future provider SDKs and private keys behind backend integration interfaces.
