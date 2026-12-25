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


def r(xs) -> list[float]:
    return [round(float(x), 2) for x in xs]


def main(out: Path) -> None:
    out.mkdir(parents=True, exist_ok=True)
    for old in out.glob("*.json"):
        old.unlink()
    fc = Forecaster(settings.models_dir)
    symbols = sorted(fc.companies)
    ranges = fc.forecast_many(symbols)
    bt = fc.backtest
    index = []
    for s in symbols:
        c, rg = fc.companies[s], ranges[s]
        doc = {
            "s": s, "n": c.name, "sector": c.sector,
            "dates": [str(d) for d in c.dates[-HISTORY:]],
            "hist": r(c.closes[-HISTORY:]),
            "mid": r(rg.mid), "low": r(rg.low), "high": r(rg.high),
        }
        b = bt["companies"].get(s)
        if b:
            doc["bt"] = {"origin": bt["origin"], "last": b["last"], "mid": b["mid"], "low": b["low"], "high": b["high"], "actual": b["actual"]}
        (out / f"{s}.json").write_text(json.dumps(doc, separators=(",", ":")))
        last = float(c.closes[-1])
        index.append({"s": s, "n": c.name, "sector": c.sector, "last": round(last, 2), "end": str(c.dates[-1]),
                      "m30": round(float(rg.mid[29]), 2), "l30": round(float(rg.low[29]), 2), "h30": round(float(rg.high[29]), 2)})
    (out / "index.json").write_text(json.dumps(index, separators=(",", ":")))
    rep = {k: fc.report[k] for k in ("forecasts", "companies", "origins", "model_error", "no_change_error", "inside_range", "range_width", "range_score", "simple_rule", "by_horizon", "data_end")}
    rep["backtest_origin"] = bt["origin"]
    rep["backtest_dates"] = bt["dates"]
    (out / "report.json").write_text(json.dumps(rep, separators=(",", ":")))
    print(f"Wrote {len(index)} companies to {out}")


if __name__ == "__main__":
    main(Path(sys.argv[1] if len(sys.argv) > 1 else "../frontend/public/data"))
