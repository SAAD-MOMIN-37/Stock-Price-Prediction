"""Response models."""

from __future__ import annotations

from pydantic import BaseModel, Field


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
    predicted_close: float = Field(..., description="Middle forecast for the last day")
    low: float = Field(..., description="10th percentile price for the last day")
    high: float = Field(..., description="90th percentile price for the last day")
    change: float
    change_pct: float
    history_dates: list[str]
    history: list[float] = Field(..., description="Closing prices, adjusted for stock splits")
    forecast: list[float] = Field(..., description="Middle forecast, one value per trading day")
    forecast_low: list[float]
    forecast_high: list[float]


class Backtest(BaseModel):
    symbol: str
    origin: str = Field(..., description="Day the forecast was made, by a model that had not seen anything after it")
    dates: list[str]
    last_close: float
    low: list[float]
    mid: list[float]
    high: list[float]
    actual: list[float]
    inside_range: float = Field(..., description="Share of days the real price stayed inside the range")


class HorizonResult(BaseModel):
    model_error: float
    no_change_error: float
    inside_range: float
    range_width: float
    direction_right: float
    range_score: float = Field(..., description="Range width plus 10x any miss, as a share of the price. Lower is better.")


class RuleResult(BaseModel):
    inside_range: float
    range_width: float
    range_score: float


class SimpleRule(RuleResult):
    by_horizon: dict[str, RuleResult]


class Report(BaseModel):
    forecasts: int
    companies: int
    origins: list[str]
    model_error: float
    no_change_error: float
    inside_range: float
    range_width: float
    range_score: float
    simple_rule: SimpleRule = Field(..., description="Today's price plus or minus 1.28 x recent volatility x sqrt(days), calibrated the same way")
    by_horizon: dict[str, HorizonResult]
    data_end: str
