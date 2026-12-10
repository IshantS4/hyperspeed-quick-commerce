import json
from pathlib import Path
from sys import path

ROOT = Path(__file__).resolve().parents[1]


def main() -> None:
    path.insert(0, str(ROOT / "backend"))
    from sqlalchemy.orm import Session

    from app.core.config import get_settings
    from app.core.database import database_engine
    from app.services.demo_seed import seed_demo

    settings = get_settings()
    engine = database_engine(settings)
    try:
        with Session(engine) as session, session.begin():
            totals = seed_demo(session, settings)
        print(json.dumps(totals, sort_keys=True))
    finally:
        engine.dispose()


if __name__ == "__main__":
    main()
