"""Write the JSON files the static website reads, using the same Forecaster as the API.

    python scripts/export_static.py ../frontend/public/data
"""

from __future__ import annotations

import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from app.config import settings  # noqa: E402
from app.forecaster import Forecaster  # noqa: E402

HISTORY = 180


def main(out: Path) -> None:
    out.mkdir(parents=True, exist_ok=True)
    fc = Forecaster(settings.models_dir)
    symbols = sorted(fc.companies)
    paths = fc.forecast_many(symbols)
    index = []
    for s in symbols:
        c, path = fc.companies[s], paths[s]
        (out / f"{s}.json").write_text(json.dumps({
            "s": s, "n": c.name, "sector": c.sector,
            "dates": [str(d) for d in c.dates[-HISTORY:]],
            "hist": [round(float(x), 2) for x in c.closes[-HISTORY:]],
            "pred": [round(float(x), 2) for x in path],
        }, separators=(",", ":")))
        index.append({"s": s, "n": c.name, "sector": c.sector, "last": round(float(c.closes[-1]), 2), "p30": round(float(path[29]), 2), "end": str(c.dates[-1])})
    (out / "index.json").write_text(json.dumps(index, separators=(",", ":")))
    print(f"Wrote {len(index)} companies to {out}")


if __name__ == "__main__":
    main(Path(sys.argv[1] if len(sys.argv) > 1 else "../frontend/public/data"))
