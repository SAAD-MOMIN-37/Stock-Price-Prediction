"""API routes."""

from __future__ import annotations

from fastapi import APIRouter, HTTPException, Query, Request

from .config import HISTORY_DAYS, MAX_DAYS
from .forecaster import Forecaster
from .schemas import CompanySummary, Forecast

router = APIRouter(prefix="/api/stock", tags=["Stock forecast"])


def _fc(request: Request) -> Forecaster:
    return request.app.state.forecaster


def _summary(c) -> dict:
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
    c = fc.companies.get(symbol.strip().upper())
    if c is None:
        raise HTTPException(status_code=404, detail=f"No model data for '{symbol}'. Use /api/stock/search to find a listed ticker.")
    path = fc.forecast(c.symbol)[:days]
    last = float(c.closes[-1])
    end = float(path[-1])
    return {
        **_summary(c),
        "days": days,
        "predicted_close": round(end, 2),
        "change": round(end - last, 2),
        "change_pct": round((end / last - 1) * 100, 2),
        "history_dates": [str(d) for d in c.dates[-history:]],
        "history": [round(float(x), 2) for x in c.closes[-history:]],
        "forecast": [round(float(x), 2) for x in path],
    }
