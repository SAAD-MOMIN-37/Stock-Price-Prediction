import os
import sys
from pathlib import Path

# Tests run on the bundled 2010-2016 snapshot so their expected values never move. The daily data lives in backend/data.
os.environ["DATA_DIR"] = str(Path(__file__).resolve().parent / "no-live-data")

import pytest
from fastapi.testclient import TestClient

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from app.main import app  # noqa: E402


@pytest.fixture(scope="session")
def client():
    with TestClient(app) as c:
        yield c
