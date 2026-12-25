"""Runtime settings, read from environment variables."""

from __future__ import annotations

import os
from dataclasses import dataclass, field
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent.parent
MAX_DAYS = 60       # longest forecast the API will produce
HISTORY_DAYS = 500  # most closing prices returned with a forecast


def _origins() -> list[str]:
    raw = os.getenv("ALLOWED_ORIGINS", "http://localhost:3004,http://127.0.0.1:3004")
    return [o.strip() for o in raw.split(",") if o.strip()]


@dataclass(frozen=True)
class Settings:
    models_dir: Path = Path(os.getenv("MODELS_DIR", BASE_DIR / "models"))
    data_dir: Path = Path(os.getenv("DATA_DIR", BASE_DIR / "data"))
    frontend_dist: Path = Path(os.getenv("FRONTEND_DIST", BASE_DIR.parent / "frontend" / "dist"))
    allowed_origins: list[str] = field(default_factory=_origins)


settings = Settings()
