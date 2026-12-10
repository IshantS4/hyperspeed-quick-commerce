# HyperSpeed Quick Commerce

Phase 1 provides a FastAPI contract, dependency health checks and a React navigation shell. The backend exposes interactive API docs at http://localhost:8000/docs, and the frontend runs at http://localhost:5173.

## Prerequisites

Install Docker Desktop with Docker Compose. For the frontend, install Node.js 22.12 or newer (22 LTS or 24 LTS). Install Python 3.12 if you plan to run the backend directly. Start Docker Desktop before running Compose. PostgreSQL defaults to local port 5432 and Redis to 6379. If either port is in use, set `POSTGRES_PORT` or `REDIS_HOST_PORT` in `.env`. For a backend running directly on your machine, update its connection URLs to match.

## Backend with Docker Compose

From the repository root, run the following on Windows or macOS.

```shell
docker compose up -d --build --wait backend
```

Compose starts PostgreSQL and Redis before the backend. The API listens at http://127.0.0.1:8000/docs and reloads when files in `backend/` change. Follow the frontend steps for your platform below.

## Windows (PowerShell)

To run the backend directly on Windows, use PowerShell from the repository root.

```powershell
if (-not (Test-Path .env)) { Copy-Item .env.example .env }
docker compose up -d --wait postgres redis
py -3.12 -m venv backend/.venv
.\backend\.venv\Scripts\python.exe -m pip install -e './backend[dev]'
.\backend\.venv\Scripts\python.exe -m uvicorn app.main:app --reload --app-dir backend
```

Open a second PowerShell terminal at the repository root.

```powershell
Set-Location frontend
npm.cmd ci
npm.cmd run dev
```

Check the backend from a third terminal.

```powershell
Invoke-RestMethod http://localhost:8000/api/v1/health | ConvertTo-Json
```

## macOS (Terminal)

To run the backend directly on macOS, use Terminal from the repository root.

```bash
test -f .env || cp .env.example .env
docker compose up -d --wait postgres redis
python3.12 -m venv backend/.venv
./backend/.venv/bin/python -m pip install -e './backend[dev]'
./backend/.venv/bin/python -m uvicorn app.main:app --reload --app-dir backend
```

Open a second terminal at the repository root.

```bash
cd frontend
npm ci
npm run dev
```

Check the backend from a third terminal.

```bash
curl -fsS http://localhost:8000/api/v1/health
```

## Local behavior

- Start Uvicorn with or without Compose. Health reports dependency reachability on each request. With PostgreSQL or Redis down, the status is `degraded`. `ready` reflects PostgreSQL reachability.
- OSRM is disabled by default. To enable it, prepare a local regional OSRM dataset, uncomment the service, set `OSRM_ENABLED=true`, and set the health probe coordinates to a location covered by the dataset.
- Vite can run with the backend offline. Overview displays the connection status, and the other screens render their navigation and placeholders. Set `VITE_API_BASE_URL` as a frontend environment variable if using another API origin. Keep backend `FRONTEND_ORIGIN` aligned with the actual Vite origin.
- The map placeholder needs no tile service or paid API key. See [API contract](docs/API_CONTRACT.md) for current endpoint behavior and [OpenAPI JSON](docs/openapi.json) for exact schemas.

Stop development servers running directly on your machine with Ctrl+C. Use `docker compose down` to stop the Compose services.

## Checks and contract generation

From the repository root on Windows.

```powershell
.\backend\.venv\Scripts\python.exe -m ruff check backend scripts
.\backend\.venv\Scripts\python.exe -m pytest backend
.\backend\.venv\Scripts\python.exe scripts/export_openapi.py
npm.cmd --prefix frontend run generate:api
npm.cmd --prefix frontend run lint
npm.cmd --prefix frontend run typecheck
npm.cmd --prefix frontend test
```

From the repository root on macOS.

```bash
./backend/.venv/bin/python -m ruff check backend scripts
./backend/.venv/bin/python -m pytest backend
./backend/.venv/bin/python scripts/export_openapi.py
npm --prefix frontend run generate:api
npm --prefix frontend run lint
npm --prefix frontend run typecheck
npm --prefix frontend test
```
