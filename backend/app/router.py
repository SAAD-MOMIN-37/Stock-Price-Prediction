"""API routes."""

from __future__ import annotations

import numpy as np
from fastapi import APIRouter, HTTPException, Query, Request

from .config import HISTORY_DAYS, MAX_DAYS
from .forecaster import Company, Forecaster
from .schemas import Backtest, CompanySummary, Forecast, Report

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


def _summary(c: Company) -> dict:
    return {"symbol": c.symbol, "name": c.name, "sector": c.sector, "last_close": round(float(c.closes[-1]), 2), "last_date": str(c.dates[-1])}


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


@router.get("/report", response_model=Report)
def report(request: Request) -> dict:
    """How the model did on the held-out months (July to December 2016), against the 'no change' baseline."""
    return _fc(request).report
