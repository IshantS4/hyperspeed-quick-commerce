# HyperSpeed Quick Commerce

HyperSpeed provides PostgreSQL-backed orders, fleet, inventory, dashboard and map APIs with repeatable Bengaluru demo data. Phase 3 adds dispatch optimization with inventory reservations, rider matching, batching, routes and customer ETAs. The backend serves interactive docs at http://127.0.0.1:8000/docs and the frontend runs at http://localhost:5173.

## Prerequisites

Install Docker Desktop with Docker Compose. For the frontend, install Node.js 22.12 or newer (22 LTS or 24 LTS). Start Docker Desktop before running Compose. PostgreSQL defaults to local port 5432 and Redis to 6379. If either port is in use, set `POSTGRES_PORT` or `REDIS_HOST_PORT` in `.env`.

## Backend on Windows and macOS

Run from the repository root.

```shell
docker compose up -d --build --wait backend
docker compose exec backend alembic upgrade head
docker compose exec backend python /scripts/seed_demo_data.py
```

The seed uses `SIMULATION_DEFAULT_RANDOM_SEED` (default 42) for coordinates, stock, riders and sample orders. Initial demo timestamps are relative to the first seed run. Running the command again preserves existing orders, stock, and rider state. Check the records at http://127.0.0.1:8000/api/v1/stores or use the [API contract](docs/API_CONTRACT.md).

Compose starts PostgreSQL and Redis before the backend, and Uvicorn reloads when files in `backend/` change. Use `docker compose down` to stop these services and keep the database volume.

## Frontend on Windows (PowerShell)

```powershell
Set-Location frontend
npm.cmd ci
npm.cmd run dev
```

## Frontend on macOS (Terminal)

```bash
cd frontend
npm ci
npm run dev
```

Vite can run with the backend offline. Overview displays connection status. Set `VITE_API_BASE_URL` if using a different API origin.

## Dispatch a demo order

Create a fresh simulated order with `POST /api/v1/orders` using a seeded SKU such as `SKU-MILK-1L`. Call `POST /api/v1/dispatch/optimize` with `{"mode":"optimized","order_ids":["<order-id>"]}`, then read the saved plan using its `dispatch_plan_id`. The [API contract](docs/API_CONTRACT.md) lists the request scope and response fields. Seeded orders and riders use real elapsed time for SLA and break deadlines, so old seeded records can expire.

The default routing provider uses a deterministic synthetic Bengaluru road graph with `OSRM_ENABLED=false`. To use an optional OSRM instance, set `OSRM_ENABLED=true` and use an `OSRM_BASE_URL` reachable from the backend container. For example, use `http://host.docker.internal:5000` for a host service on Docker Desktop or `http://osrm:5000` for a Compose service. Set `GEO_GRID_REDIS_ENABLED=true` to use Redis for planning-cycle Geo-Grid snapshots.

## Run paired simulations

```powershell
docker compose exec -T -w / backend python scripts/run_simulation.py
docker compose exec -T -w / backend python scripts/benchmark_dispatch.py
```

The simulation CLI saves both policies and prints their run IDs and comparison. The benchmark measures optimized dispatch with 550 simultaneous active orders. See [Simulation and benchmarks](docs/SIMULATION_AND_BENCHMARKS.md) for quick runs, live disruptions, KPI definitions and measured results.

## Checks and contract generation

Run backend checks from the repository root with the Compose services running. The integration suite creates and drops temporary PostgreSQL schemas, leaving seeded data available between runs.

```shell
docker compose exec backend alembic check
docker compose exec backend ruff check app alembic tests /scripts
docker compose exec backend python -m pytest
docker compose exec backend python /scripts/export_openapi.py
```

Run frontend checks from the repository root on Windows.

```powershell
npm.cmd --prefix frontend run generate:api
npm.cmd --prefix frontend run lint
npm.cmd --prefix frontend run typecheck
npm.cmd --prefix frontend test
```

On macOS, use `npm` in place of `npm.cmd`.
