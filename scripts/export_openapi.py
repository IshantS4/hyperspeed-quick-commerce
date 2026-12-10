import json
from pathlib import Path
from sys import path

ROOT = Path(__file__).resolve().parents[1]


def main() -> None:
    path.insert(0, str(ROOT / "backend"))
    from app.core.config import Settings
    from app.main import create_app

    # Export the canonical development API even when local .env values differ.
    settings = Settings.model_construct(app_env="development", api_v1_prefix="/api/v1")
    output = ROOT / "docs" / "openapi.json"
    with output.open("w", encoding="utf-8", newline="\n") as stream:
        json.dump(
            create_app(settings).openapi(),
            stream,
            ensure_ascii=False,
            indent=2,
            sort_keys=True,
        )
        stream.write("\n")


if __name__ == "__main__":
    main()
