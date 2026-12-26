"""Write the JSON files the static website reads, using the same Forecaster as the API.

    python scripts/export_static.py ../frontend/public/data

Files:
    index.json     one screener row per company (short keys to keep it small)
    c/<TICKER>.json  two years of daily candles, the 60-day range and the look-back test
    i/<TICKER>.json  one-minute bars for the last trading day and five-minute bars for the last five
    overview.json  sector summary for the market page
    report.json    the held-out test results
    meta.json      when the data ends and when it was built
"""

from __future__ import annotations

import json
import re
import sys
from datetime import datetime, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

import pandas as pd  # noqa: E402

from app.config import settings  # noqa: E402
from app.forecaster import Forecaster  # noqa: E402
from pipeline.intraday import bars  # noqa: E402

CANDLES = 504  # two years of trading days


def r(xs, nd: int = 2) -> list[float]:
    return [round(float(x), nd) for x in xs]


def opt(x, nd: int = 4):
    return None if x is None else round(float(x), nd)


def dump(path: Path, obj) -> None:
    path.write_text(json.dumps(obj, separators=(",", ":")))


def columns(p: pd.DataFrame) -> dict:
    """Bars as short columns. Times are New York wall-clock times written as Unix seconds, so charts show them as they are."""
    return {"t": [int(t.timestamp()) for t in p["time"]], "o": r(p["open"]), "h": r(p["high"]), "l": r(p["low"]), "c": r(p["close"]),
            "v": [int(v) for v in p["volume"].fillna(0)]}


def export_minutes(path: Path, out: Path, symbols: set[str]) -> int:
    """Write the minute files. Without a download (a fresh clone) the site simply has no minute charts."""
    out.mkdir(parents=True, exist_ok=True)
    if not path.exists():
        return 0
    n = 0
    for s, p in pd.read_parquet(path).groupby("symbol"):
        if s in symbols:
            last = p[p["time"].dt.normalize() == p["time"].max().normalize()]
            dump(out / f"{s}.json", {"one": columns(last), "five": columns(bars(p, 5))})
            n += 1
    return n


def company_caps(path: Path, names: dict[str, str]) -> dict[str, float]:
    """Market value per ticker. Yahoo gives the whole company's value for each share class, so classes share it equally."""
    if not path.exists():
        return {}
    caps = pd.read_csv(path, keep_default_na=False, na_values={"market_cap": [""]}).set_index("symbol")["market_cap"].dropna().astype(float).to_dict()
    base = {s: re.sub(r"\s*\(Class \w\)", "", n) for s, n in names.items()}
    classes = pd.Series(base).value_counts()
    return {s: caps[s] / classes[base[s]] for s in names if s in caps}


def main(out: Path) -> None:
    # Company files live in their own folder so a ticker such as META can never clash with meta.json
    # on a case-insensitive file system.
    (out / "c").mkdir(parents=True, exist_ok=True)
    for old in [*out.glob("*.json"), *(out / "c").glob("*.json"), *(out / "i").glob("*.json")]:
        old.unlink()
    fc = Forecaster(settings.models_dir, settings.data_dir)
    rows = fc.rows
    ranges = fc.forecast_many([row.symbol for row in rows])
    one_day = fc.one_day()
    bt = fc.backtest
    index = []
    caps = company_caps(settings.data_dir / "profiles.csv", {row.symbol: fc.companies[row.symbol].name for row in rows})
    for row in rows:
        s, c, rg, st = row.symbol, fc.companies[row.symbol], ranges[row.symbol], row.stats
        k = slice(-CANDLES, None)
        doc = {
            "s": s, "n": c.name, "sector": c.sector, "industry": c.industry,
            "t": [str(d) for d in c.dates[k]],
            "o": r(c.open[k]), "h": r(c.high[k]), "l": r(c.low[k]), "c": r(c.close[k]), "v": [int(v) for v in c.volume[k]],
            "mid": r(rg.mid), "low": r(rg.low), "high": r(rg.high),
        }
        b = bt["companies"].get(s)
        if b:
            doc["bt"] = {"origin": bt["origin"], "dates": bt["dates"], "last": b["last"], "mid": b["mid"], "low": b["low"], "high": b["high"], "actual": b["actual"]}
        dump(out / "c" / f"{s}.json", doc)
        index.append({
            "s": s, "n": c.name, "sec": c.sector, "ind": c.industry, "last": round(row.last, 2), "date": row.date,
            "r1d": opt(one_day.get(s)), "r1w": opt(st["r1w"]), "r1m": opt(st["r1m"]), "r3m": opt(st["r3m"]), "r1y": opt(st["r1y"]),
            "vol": opt(st["vol"]), "av": None if st["avgvol"] is None else int(st["avgvol"]), "offhi": opt(st["off_hi"]),
            "rsi": opt(st["rsi"], 1), "a50": st["above50"], "a200": st["above200"],
            "sp": int(c.sp500),
            "cap": round(caps[s] / 1e6) if s in caps else None,  # millions of dollars
            "l30": round(row.low30, 2), "m30": round(row.mid30, 2), "h30": round(row.high30, 2),
            "sw": round(row.swing30, 4), "risk": st["risk"],
            "spark": r(c.close[-63:][::3]),  # about three months, every third day, for the row sparkline
        })
    dump(out / "index.json", index)
    minutes = export_minutes(settings.data_dir / "minutes.parquet", out / "i", {row.symbol for row in rows})
    dump(out / "overview.json", fc.overview())
    rep = {k: fc.report[k] for k in ("forecasts", "companies", "origins", "model_error", "no_change_error", "inside_range", "range_width",
                                     "range_score", "simple_rule", "by_horizon", "data_end", "architecture", "selection", "trained_on", "train_forecasts", "val_window", "test_window") if k in fc.report}
    rep["backtest_origin"] = bt["origin"]
    rep["backtest_dates"] = bt["dates"]
    dump(out / "report.json", rep)
    fetch = settings.data_dir / "fetch.json"
    live = json.loads(fetch.read_text()) if fetch.exists() else {}
    dump(out / "meta.json", {
        "data_end": fc.data_end, "built": datetime.now(timezone.utc).isoformat(timespec="minutes"), "companies": len(index),
        "fetched_at": live.get("fetched_at"), "intraday": bool(live.get("intraday")),  # True: the last candle is today's, still trading
        "model": {k: fc.report.get(k) for k in ("architecture", "trained_on")},
    })
    print(f"Wrote {len(index)} companies to {out}, {minutes} with minute prices, data ends {fc.data_end}")


if __name__ == "__main__":
    main(Path(sys.argv[1] if len(sys.argv) > 1 else "../frontend/public/data"))
