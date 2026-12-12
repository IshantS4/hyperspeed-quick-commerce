from contextlib import asynccontextmanager
from typing import Any

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.openapi.utils import get_openapi
from pydantic.json_schema import models_json_schema
from sqlalchemy.orm import sessionmaker

from app.api.v1 import arena, dispatch, fleet, health, operations, orders, simulation, websocket
from app.core.config import Settings, get_settings
from app.core.database import database_engine, database_lifespan
from app.core.errors import ERROR_RESPONSES, register_error_handlers
from app.realtime.stream import OperationsStream
from app.schemas.dispatch import DispatchCandidate, OrderBatch
from app.schemas.fleet import RiderLocation
from app.schemas.operations import OPERATIONS_EVENT_DATA, OperationsEvent
from app.simulation.worker import SimulationWorker


def add_openapi_contract(app: FastAPI, settings: Settings) -> dict[str, Any]:
    if app.openapi_schema is None:
        document = get_openapi(title=app.title, version=app.version, routes=app.routes)
        # Keep domain contracts with no REST operation and the socket envelope in the export.
        _, supplemental = models_json_schema(
            [
                (DispatchCandidate, "serialization"),
                (OrderBatch, "serialization"),
                (RiderLocation, "serialization"),
                (OperationsEvent, "serialization"),
                *(
                    (model, "serialization")
                    for model in dict.fromkeys(OPERATIONS_EVENT_DATA.values())
                ),
            ],
            ref_template="#/components/schemas/{model}",
        )
        schemas = document.setdefault("components", {}).setdefault("schemas", {})
        for name, schema in supplemental["$defs"].items():
            schemas.setdefault(name, schema)
        document["x-websocket"] = {
            f"{settings.api_v1_prefix}/ws/operations": {
                "message": {"$ref": "#/components/schemas/OperationsEvent"},
                "event_data": {
                    event.value: {"$ref": f"#/components/schemas/{model.__name__}"}
                    for event, model in OPERATIONS_EVENT_DATA.items()
                },
                "unavailable_close_code": 1013,
            }
        }
        app.openapi_schema = document
    return app.openapi_schema


def create_app(settings: Settings | None = None) -> FastAPI:
    settings = settings or get_settings()
    development = settings.app_env == "development"
    engine = database_engine(settings)

    @asynccontextmanager
    async def lifespan(app: FastAPI):
        async with database_lifespan(engine)(app):
            factory = app.state.session_factory
            stream = OperationsStream(factory, settings)
            app.state.operations_stream = stream
            async with stream.running():
                worker = SimulationWorker(factory, settings.tomtom_api_key)
                app.state.simulation_worker = worker
                worker.start()
                try:
                    yield
                finally:
                    worker.stop()

    app = FastAPI(
        title="HyperSpeed Quick Commerce",
        version="0.1.0",
        docs_url="/docs" if development else None,
        redoc_url=None,
        responses=ERROR_RESPONSES,
        lifespan=lifespan,
    )
    app.state.settings = settings
    app.state.session_factory = sessionmaker(engine)
    app.add_middleware(
        CORSMiddleware,
        allow_origins=[str(settings.frontend_origin).rstrip("/")],
        allow_methods=["GET", "POST"],
        allow_headers=["Content-Type"],
    )
    register_error_handlers(app)
    for module in (health, operations, orders, fleet, dispatch, simulation, arena, websocket):
        app.include_router(module.router, prefix=settings.api_v1_prefix)

    def openapi() -> dict[str, Any]:
        return add_openapi_contract(app, settings)

    app.openapi = openapi
    return app


app = create_app()
