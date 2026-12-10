# Decisions

## Repository reconnaissance

The starting workspace contained the master specification and `AGENTS.md`. Phase 0 establishes the shared contract, design notes, and local configuration template. The backend, frontend, migrations, dependency manifests, OpenAPI export, tests, and deployment files belong to subsequent phases.

## Decisions from the specification

| Decision | Rationale |
|---|---|
| Use a monorepo with independent backend and frontend entry points. | Both teams share a versioned contract and can work against fixtures or a mock API. |
| Use FastAPI, Pydantic, SQLAlchemy 2.x, Alembic, and PostgreSQL. | Typed boundary validation, migrations, and transactional persistence protect dispatch and inventory state. |
| Use Redis for transient state and pub/sub where configured. | PostgreSQL owns durable state. An in-memory Geo-Grid supports local simulation and degraded operation. |
| Use React, TypeScript strict mode, Vite, Tailwind CSS, Leaflet, and Recharts. | The frontend renders maps, metrics, and operational state through versioned REST and WebSocket interfaces. |
| Keep optimization and simulation in backend services. | Both the live flow and simulator can enforce the same constraints and calculate metrics consistently. |
| Default to local operation with OSRM disabled. | The seeded simulator and routing fallbacks keep the demo reproducible without paid credentials. |
| Compare against `nearest_store_first_available_rider`. | A single named baseline preserves fair, reproducible comparisons. |

## Implementation sequence and dependencies

1. Phase 1 establishes FastAPI health, Pydantic schemas, OpenAPI export, a typed React/Vite client, Docker Compose for PostgreSQL and Redis, startup instructions, and CI. It needs Python, Node.js/npm, and Docker Compose for the shared dev services.
2. Phase 2 adds the domain, migrations, and deterministic demo data. Phase 3 depends on that domain for Geo-Grid dispatch, SciPy matching, and NetworkX/local routing, with OR-Tools where the problem calls for constrained optimization. OSRM is optional.
3. Phase 4 adds shared simulation and benchmarking. Choose one simulation implementation, either SimPy or a deterministic event loop, when that phase begins. Phase 5 adds dashboard and realtime integration. Phase 6 measures performance and packages the demo.

Record stack changes here with their rationale before implementation. Phase 1 uses the published [API contract](API_CONTRACT.md#phase-1-behavior-and-request-parameters). The backend pins FastAPI and Pydantic to keep OpenAPI generation reproducible, and the frontend locks its generator with npm.
