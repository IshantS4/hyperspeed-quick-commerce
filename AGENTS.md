# Copilot Workspace Instructions — HyperSpeed Quick Commerce

Before creating or editing ANY file, read `COPILOT_PROJECT_SPEC.md` at the repository root. It is the single source of truth.

## Non-Negotiable Rules
1. Follow exact canonical entity names, snake_case REST JSON keys, units (`_meters`, `_seconds`, `_inr`, `_percent`), and fixed enum wire values in Section 7, 8, and 26 of `COPILOT_PROJECT_SPEC.md`.
2. Backend (FastAPI + Pydantic + SQLAlchemy 2.x + PostgreSQL) owns all optimization, scoring, simulation, ETA, and KPI logic. Never duplicate business logic in the React frontend.
3. Contract first: any API change must update Pydantic schemas, `docs/API_CONTRACT.md`, OpenAPI export, and frontend types together.
4. Hard constraints (SKU inventory, rider capacity, store load, break/workload limits) cannot be overridden by soft scores.
5. Local-first: everything must run with `OSRM_ENABLED=false` and zero paid API keys. Never fabricate KPI numbers or claim targets are met without measured simulation output.
6. Keep changes scoped strictly to the requested phase. Do not rewrite unrelated working modules.
7. Run relevant tests/linters (`pytest`, `ruff`, `npm run typecheck`) after changes and report real results.