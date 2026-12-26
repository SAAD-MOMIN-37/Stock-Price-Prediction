"""API routes."""

from __future__ import annotations

from typing import Literal

import numpy as np
from fastapi import APIRouter, HTTPException, Query, Request

from . import indicators as ind
from .config import HISTORY_DAYS, MAX_DAYS
from .forecaster import Company, Forecaster, Row
from .schemas import Backtest, CompanySummary, Compare, Forecast, Indicators, Overview, Report, Screener

router = APIRouter(prefix="/api/stock", tags=["Stock forecast"])


def _fc(request: Request) -> Forecaster:
    return request.app.state.forecaster


def _company(fc: Forecaster, symbol: str) -> Company:
    c = fc.companies.get(symbol.strip().upper())
    if c is None:
        raise HTTPException(status_code=404, detail=f"No data for '{symbol}'. Use /api/stock/search to find a listed ticker.")
    return c


def _r(xs) -> list[float]:
    return [round(float(x), 2) for x in xs]


def _opt(xs) -> list[float | None]:
    return [None if not np.isfinite(x) else round(float(x), 4) for x in xs]


def _summary(c: Company) -> dict:
    return {"symbol": c.symbol, "name": c.name, "sector": c.sector, "last_close": round(float(c.close[-1]), 2), "last_date": str(c.dates[-1])}


def _r4(x):
    return None if x is None else round(float(x), 4)


def _row(r: Row) -> dict:
    st = {k: (_r4(v) if isinstance(v, float) else v) for k, v in r.stats.items()}
    return {"symbol": r.symbol, "name": r.name, "sector": r.sector, "industry": r.industry,
            "last_close": round(r.last, 2), "last_date": r.date,
            "r1w": st["r1w"], "r1m": st["r1m"], "r3m": st["r3m"], "r1y": st["r1y"],
            "volatility": st["vol"], "avg_volume": st["avgvol"], "off_high": st["off_hi"], "rsi": st["rsi"],
            "above_sma50": st["above50"], "above_sma200": st["above200"],
            "low30": round(r.low30, 2), "mid30": round(r.mid30, 2), "high30": round(r.high30, 2),
            "swing30": round(r.swing30, 4), "risk": st["risk"]}


SORTS = {
    "symbol": lambda r: r.symbol, "price": lambda r: r.last, "swing30": lambda r: r.swing30, "risk": lambda r: r.stats["risk"],
    "r1w": lambda r: r.stats["r1w"], "r1m": lambda r: r.stats["r1m"], "r3m": lambda r: r.stats["r3m"], "r1y": lambda r: r.stats["r1y"],
    "volume": lambda r: r.stats["avgvol"], "rsi": lambda r: r.stats["rsi"], "off_high": lambda r: r.stats["off_hi"],
}


@router.get("/companies", response_model=list[CompanySummary])
def companies(request: Request) -> list[dict]:
    return [_summary(c) for _, c in sorted(_fc(request).companies.items())]


@router.get("/search", response_model=list[CompanySummary])
def search(request: Request, q: str = Query(..., min_length=1, max_length=40), limit: int = Query(20, ge=1, le=50)) -> list[dict]:
    needle = q.strip().lower()
    hits = [c for c in _fc(request).companies.values() if c.symbol.lower().startswith(needle) or needle in c.name.lower()]
    hits.sort(key=lambda c: (not c.symbol.lower().startswith(needle), c.symbol))
    return [_summary(c) for c in hits[:limit]]


@router.get("/predict", response_model=Forecast)
def predict(
    request: Request,
    symbol: str = Query(..., min_length=1, max_length=10),
    days: int = Query(30, ge=1, le=MAX_DAYS),
    history: int = Query(120, ge=1, le=HISTORY_DAYS),
) -> dict:
    fc = _fc(request)
    c = _company(fc, symbol)
    r = fc.forecast(c.symbol)
    last, end = float(c.closes[-1]), float(r.mid[days - 1])
    return {
        **_summary(c),
        "days": days,
        "predicted_close": round(end, 2),
        "low": round(float(r.low[days - 1]), 2),
        "high": round(float(r.high[days - 1]), 2),
        "change": round(end - last, 2),
        "change_pct": round((end / last - 1) * 100, 2),
        "history_dates": [str(d) for d in c.dates[-history:]],
        "history": _r(c.closes[-history:]),
        "forecast": _r(r.mid[:days]),
        "forecast_low": _r(r.low[:days]),
        "forecast_high": _r(r.high[:days]),
    }


@router.get("/backtest", response_model=Backtest)
def backtest(request: Request, symbol: str = Query(..., min_length=1, max_length=10)) -> dict:
    """What a model that had not seen the last 60 trading days forecast, next to what really happened."""
    fc = _fc(request)
    c = _company(fc, symbol)
    b = fc.backtest["companies"].get(c.symbol)
    if b is None:
        raise HTTPException(status_code=404, detail=f"'{c.symbol}' does not have enough history for a look-back test.")
    actual, low, high = np.array(b["actual"]), np.array(b["low"]), np.array(b["high"])
    return {"symbol": c.symbol, "origin": fc.backtest["origin"], "dates": fc.backtest["dates"], "last_close": b["last"],
            "low": b["low"], "mid": b["mid"], "high": b["high"], "actual": b["actual"],
            "inside_range": round(float(((actual >= low) & (actual <= high)).mean()), 3)}


@router.get("/screener", response_model=Screener)
def screener(
    request: Request,
    sector: list[str] = Query(default=[], description="Repeat to allow several sectors"),
    min_price: float | None = Query(None, ge=0), max_price: float | None = Query(None, ge=0),
    max_swing: float | None = Query(None, gt=0, description="Most allowed 30-day model swing, as a share (0.1 = 10%)"),
    min_swing: float | None = Query(None, ge=0),
    min_r1m: float | None = None, max_r1m: float | None = None,
    min_volume: float | None = Query(None, ge=0, description="Least average daily shares"),
    rsi_below: float | None = Query(None, ge=0, le=100), rsi_above: float | None = Query(None, ge=0, le=100),
    above_sma200: bool | None = None,
    near_high: float | None = Query(None, ge=0, le=1, description="Within this share of the 52-week high"),
    q: str | None = Query(None, max_length=40),
    sort: Literal["symbol", "price", "swing30", "risk", "r1w", "r1m", "r3m", "r1y", "volume", "rsi", "off_high"] = "symbol",
    order: Literal["asc", "desc"] = "asc",
    limit: int = Query(100, ge=1, le=600), offset: int = Query(0, ge=0),
) -> dict:
    """Filter and sort every company, like a stock screener. All filters are optional and combine with AND."""
    wanted = {x.lower() for x in sector}
    needle = (q or "").strip().lower()

    def keep(r: Row) -> bool:
        st = r.stats
        checks = [
            not wanted or r.sector.lower() in wanted,
            min_price is None or r.last >= min_price, max_price is None or r.last <= max_price,
            max_swing is None or r.swing30 <= max_swing, min_swing is None or r.swing30 >= min_swing,
            min_r1m is None or (st["r1m"] is not None and st["r1m"] >= min_r1m),
            max_r1m is None or (st["r1m"] is not None and st["r1m"] <= max_r1m),
            min_volume is None or (st["avgvol"] or 0) >= min_volume,
            rsi_below is None or (st["rsi"] is not None and st["rsi"] < rsi_below),
            rsi_above is None or (st["rsi"] is not None and st["rsi"] > rsi_above),
            above_sma200 is None or st["above200"] == above_sma200,
            near_high is None or st["off_hi"] >= -near_high,
            not needle or r.symbol.lower().startswith(needle) or needle in r.name.lower(),
        ]
        return all(checks)

    hits = [r for r in _fc(request).rows if keep(r)]
    key = SORTS[sort]
    present = [r for r in hits if key(r) is not None]
    present.sort(key=key, reverse=order == "desc")
    hits = present + [r for r in hits if key(r) is None]  # missing values always last
    return {"total": len(hits), "rows": [_row(r) for r in hits[offset:offset + limit]]}


@router.get("/indicators", response_model=Indicators)
def indicators(
    request: Request,
    symbol: str = Query(..., min_length=1, max_length=10),
    days: int = Query(250, ge=20, le=2000, description="Trading days of candles to return"),
) -> dict:
    """Daily candles with moving averages, RSI, MACD and Bollinger Bands. Indicators use the full history, so the first
    returned values are already warmed up."""
    c = _company(_fc(request), symbol)
    x = c.close
    line, sig, hist = ind.macd(x)
    mid, up, lo = ind.bollinger(x)
    cut = slice(-days, None)
    return {
        "symbol": c.symbol,
        "candles": [{"time": str(d), "open": round(float(o), 2), "high": round(float(h), 2), "low": round(float(l), 2),
                     "close": round(float(cl), 2), "volume": float(v)}
                    for d, o, h, l, cl, v in zip(c.dates[cut], c.open[cut], c.high[cut], c.low[cut], x[cut], c.volume[cut])],
        "sma": {str(n): _opt(ind.sma(x, n)[cut]) for n in (20, 50, 200)},
        "ema": {str(n): _opt(ind.ema(x, n)[cut]) for n in (12, 26)},
        "rsi": _opt(ind.rsi(x)[cut]),
        "macd": {"line": _opt(line[cut]), "signal": _opt(sig[cut]), "hist": _opt(hist[cut])},
        "bollinger": {"mid": _opt(mid[cut]), "upper": _opt(up[cut]), "lower": _opt(lo[cut])},
    }


@router.get("/compare", response_model=Compare)
def compare(
    request: Request,
    symbols: str = Query(..., description="2 to 4 comma-separated tickers", examples=["AAPL,MSFT,NVDA"]),
    days: int = Query(250, ge=5, le=2000),
) -> dict:
    """Percent change of several companies from the same starting day."""
    fc = _fc(request)
    picked = list(dict.fromkeys(s.strip().upper() for s in symbols.split(",") if s.strip()))
    if not 2 <= len(picked) <= 4:
        raise HTTPException(status_code=422, detail="Give between 2 and 4 tickers.")
    cs = [_company(fc, s) for s in picked]
    dates = sorted(set.intersection(*(set(c.dates[-days - 5:].tolist()) for c in cs)))[-days:]
    series = []
    for c in cs:
        by = dict(zip(c.dates.tolist(), c.close.tolist()))
        base = by[dates[0]]
        series.append({"symbol": c.symbol, "name": c.name, "change": [round((by[d] / base - 1) * 100, 2) for d in dates]})
    return {"dates": dates, "series": series}


@router.get("/overview", response_model=Overview)
def overview(request: Request) -> dict:
    """The market at a glance: how each sector moved and how wide the model expects its ranges to be."""
    return _fc(request).overview()


@router.get("/report", response_model=Report)
def report(request: Request) -> dict:
    """How the model did on the held-out months, against the 'no change' baseline and a simple volatility rule."""
    return _fc(request).report
