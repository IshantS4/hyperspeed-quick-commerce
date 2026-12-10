from collections.abc import Iterator
from pathlib import Path
from uuid import uuid4

import pytest
from alembic.config import Config
from fastapi.testclient import TestClient
from sqlalchemy import Engine, create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.schema import CreateSchema, DropSchema

from alembic import command
from app.core.config import Settings
from app.core.database import database_engine
from app.main import create_app

BACKEND = Path(__file__).resolve().parents[2]


@pytest.fixture
def db_engine() -> Iterator[Engine]:
    base_engine = database_engine(Settings(_env_file=None))
    schema = f"phase2_test_{uuid4().hex}"
    with base_engine.begin() as connection:
        connection.execute(CreateSchema(schema))

    engine = create_engine(
        base_engine.url,
        connect_args={"options": f"-c search_path={schema} -c timezone=UTC -c lock_timeout=5000"},
    )
    try:
        config = Config(BACKEND / "alembic.ini")
        with engine.begin() as connection:
            config.attributes["connection"] = connection
            command.upgrade(config, "head")
        yield engine
    finally:
        engine.dispose()
        try:
            with base_engine.begin() as connection:
                connection.execute(DropSchema(schema, cascade=True))
        finally:
            base_engine.dispose()


@pytest.fixture
def client(db_engine: Engine) -> Iterator[TestClient]:
    app = create_app(Settings.model_construct())
    app.state.session_factory = sessionmaker(db_engine)
    with TestClient(app) as client:
        yield client
