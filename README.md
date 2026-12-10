# HyperSpeed Quick Commerce

HyperSpeed provides a PostgreSQL-backed operations dashboard, dispatch optimization and paired simulations with reproducible Bengaluru demo data. The dashboard runs at http://localhost:5173 and Swagger UI at http://localhost:8000/docs.

## Prerequisites

Install Docker Desktop with Docker Compose. For the frontend, install Node.js 22.12 or newer (22 LTS or 24 LTS). Start Docker Desktop before running Compose. PostgreSQL defaults to local port 5432 and Redis to 6379. If either port is in use, set `POSTGRES_PORT` or `REDIS_HOST_PORT` in `.env`.

## Backend on Windows and macOS

Start Docker Desktop and run from the repository root. Compose uses `.env` overrides when present and defaults to `OSRM_ENABLED=false`, which uses the synthetic local road graph without a paid API key.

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

Vite can run with the backend offline. In development, REST, WebSocket, and API documentation requests are proxied to `http://localhost:8000`, so the dashboard works from either `localhost` or `127.0.0.1` without a browser CORS mismatch. Set `VITE_API_PROXY_TARGET` to proxy a different backend. `VITE_API_BASE_URL` remains available for direct API access or a deployed frontend.

## Dispatch a demo order

Create a fresh simulated order with `POST /api/v1/orders` using a seeded SKU such as `SKU-MILK-1L`. Call `POST /api/v1/dispatch/optimize` with `{"mode":"optimized","order_ids":["<order-id>"]}`, then read the saved plan using its `dispatch_plan_id`. The [API contract](docs/API_CONTRACT.md) lists the request scope and response fields. Seeded orders and riders use real elapsed time for SLA and break deadlines, so old seeded records can expire.

The default routing provider uses a deterministic synthetic Bengaluru road graph with `OSRM_ENABLED=false`. To use an optional OSRM instance, set `OSRM_ENABLED=true` and use an `OSRM_BASE_URL` reachable from the backend container. For example, use `http://host.docker.internal:5000` for a host service on Docker Desktop or `http://osrm:5000` for a Compose service. Set `GEO_GRID_REDIS_ENABLED=true` to use Redis for planning-cycle Geo-Grid snapshots.

## One-command Windows judge demo

With the frontend running in its own terminal, run this from the repository root in PowerShell. The script checks Docker, brings up the backend and its dependencies, applies migrations, waits for API readiness and seeds the demo data. It submits both policies for the fixed 24-hour seed-42 scenario with demand surge, rain and store stock-out enabled, waits for the saved comparison and prints the two run IDs and URLs. A rerun creates a new pair and reuses the seeded operations data.

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\scripts\judge_demo.ps1
```

### 11-step judge walkthrough

Use a freshly seeded database for the live assignment steps so rider shifts are current. On repeat demos with expired shifts, the saved simulation route sample includes the assignment, decision reasons and ETA predictions.

1. Run `judge_demo.ps1` to start the seed-42 simulated day with 3 stores, 30 riders and 2,000 base orders. Open the dashboard while the pair runs.
2. Open **Stores** for SKU quantities and **Live Map** for rider positions and active order density.
3. Use **Orders → Place Test Order** to create a fresh simulated order with an in-stock SKU such as `SKU-MILK-1L`. Toggle **Geo-Grid** in **Live Map** and inspect stores and riders near the order's cell.
4. On **Overview**, select **Run Dispatch Optimize** and read the assignment's store, rider and decision reasons. The saved plan in Swagger also lists unassigned orders and their rejection reasons.
5. Show a **Batch** in Dispatch results or open `GET /api/v1/simulations/{run_id}` in Swagger with the optimized run ID and inspect `dispatch_sample.route.order_ids` for a saved multi-order route.
6. In **Live Map**, select a dispatched route for its stops and ETAs. For the saved simulation sample, inspect `dispatch_sample.route` and `eta_predictions` in Swagger.
7. In **Simulation**, keep **Pace run for live disruptions** enabled and select **Run optimized**. Around 32,400 simulated seconds (09:00), inject **Rain** under **Live disruptions**. Use the printed pair for the scheduled-disruption comparison.
8. Read the **Disruption log** for ETA refreshes, affected routes and the resulting replan. The saved run detail in Swagger contains affected route and order IDs in each adaptation.
9. Open **Analytics**, paste the baseline and optimized IDs printed by the script, and select **Compare runs**.
10. Review the full-run and paired-cohort charts for delivery time, SLA, cost per order, orders per rider-hour, ETA error and decision latency. Use each chart's formula button and check the delivered and undelivered counts.
11. In **Simulation → Saved runs**, copy both run IDs and open **View config** to capture the seed, schedule and settings for replay.

## Simulation and benchmark CLI

```powershell
docker compose exec -T -w / backend python scripts/run_simulation.py
docker compose exec -T -w / backend python scripts/benchmark_dispatch.py
```

Compose mounts scripts at `/scripts`, so `-w /` resolves the relative script paths above. The simulation CLI saves both policies and prints their run IDs and comparison. The benchmark measures optimized dispatch with 550 simultaneous active orders. See [Simulation and benchmarks](docs/SIMULATION_AND_BENCHMARKS.md) for quick runs, live disruptions, KPI definitions and measured results.

## Checks and contract generation

Run backend checks from the repository root with the Compose services running. The integration suite creates and drops temporary PostgreSQL schemas, leaving seeded data available between runs.

```shell
docker compose exec backend alembic current --check-head
docker compose exec backend alembic check
docker compose exec backend ruff check .
docker compose exec backend ruff check --config pyproject.toml /scripts
docker compose exec backend pytest
docker compose exec -w / backend python scripts/export_openapi.py
```

Run frontend checks from `frontend/` on Windows.

```powershell
npm.cmd run generate:api
git diff --exit-code -- ../docs/openapi.json src/types/api.ts
npm.cmd run typecheck
npm.cmd run lint
npm.cmd test
npm.cmd run build
```

On macOS, use `npm` in place of `npm.cmd`.
