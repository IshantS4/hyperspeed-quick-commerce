# Team workflow

## Ownership

- Backend owns domain constraints, persistence and migrations, Pydantic schemas, OpenAPI, REST and WebSocket behavior, optimization, ETA, simulation, KPI aggregation, provider adapters, and backend tests.
- Frontend owns the React views, map and charts, typed client, reconnect and resync behavior, presentation state, and frontend tests. Client validation supports usability. The backend makes authoritative decisions.

Develop against the [API contract](API_CONTRACT.md). The frontend can use a mock server generated from OpenAPI after the export exists. Backend fixtures and contract tests run independently of the UI.

## Branches and reviews

Use focused branches and small PRs scoped to the requested phase. Coordinate ownership of shared surfaces before parallel changes. State which endpoints, schemas, and events changed, whether OpenAPI changed, and which checks ran. Coordinate breaking changes and document a versioned migration before implementation.

A contract change updates the Pydantic schemas, this repository's API contract, OpenAPI export, frontend types, examples, and relevant tests in the same PR. Preserve fixed enum values and snake_case wire keys. Keep secrets in local environment or secret management and keep the local demo runnable with `OSRM_ENABLED=false`.

## Checks when application tooling exists

Run backend `pytest` and `ruff` and frontend `npm run typecheck`, plus the relevant unit, integration, and contract suites. Cover inventory reservation races, dispatch constraints, fallback modes, simulation reproducibility, and WebSocket reconnect, duplicates, reorder, and sequence gaps. Report actual test results and recorded benchmark evidence.
