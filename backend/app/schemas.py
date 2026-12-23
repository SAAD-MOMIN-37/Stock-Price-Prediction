"""Response models."""

from __future__ import annotations

from pydantic import BaseModel


class CompanySummary(BaseModel):
    symbol: str
    name: str
    sector: str
    last_close: float
    last_date: str


class Forecast(BaseModel):
    symbol: str
    name: str
    sector: str
    last_close: float
    last_date: str
    days: int
    predicted_close: float
    change: float
    change_pct: float
    history_dates: list[str]
    history: list[float]
    forecast: list[float]
