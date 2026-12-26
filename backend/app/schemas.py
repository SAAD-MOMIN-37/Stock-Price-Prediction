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


class ScreenerRow(BaseModel):
    symbol: str
    name: str
    sector: str
    industry: str
    last_close: float
    last_date: str
    r1w: float | None = Field(None, description="Return over 5 trading days")
    r1m: float | None
    r3m: float | None
    r1y: float | None
    volatility: float | None = Field(None, description="Annualised volatility of daily returns over the last year")
    avg_volume: float | None = Field(None, description="Average shares traded per day, last 21 days")
    off_high: float = Field(..., description="Distance below the 52-week high, as a share (0 = at the high)")
    rsi: float | None
    above_sma50: bool
    above_sma200: bool
    low30: float
    mid30: float
    high30: float
    swing30: float = Field(..., description="Half the model's 30-day range as a share of the price")
    risk: int = Field(..., description="1 = calmest, 100 = most volatile, ranked by swing30")


class Screener(BaseModel):
    total: int = Field(..., description="Companies matching the filters before the limit")
    rows: list[ScreenerRow]


class Candle(BaseModel):
    time: str
    open: float
    high: float
    low: float
    close: float
    volume: float


class Indicators(BaseModel):
    symbol: str
    candles: list[Candle]
    sma: dict[str, list[float | None]] = Field(..., description="Simple moving averages keyed by period")
    ema: dict[str, list[float | None]]
    rsi: list[float | None]
    macd: dict[str, list[float | None]] = Field(..., description="line, signal and hist")
    bollinger: dict[str, list[float | None]] = Field(..., description="mid, upper and lower")


class CompareSeries(BaseModel):
    symbol: str
    name: str
    change: list[float | None] = Field(..., description="Percent change from the first common day")


class Compare(BaseModel):
    dates: list[str]
    series: list[CompareSeries]


class SectorTile(BaseModel):
    sector: str
    companies: int
    r1d: float = Field(..., description="Median one-day return")
    r1m: float
    swing30: float = Field(..., description="Median 30-day model swing")
    leaders: list[str]
    laggards: list[str]


class Overview(BaseModel):
    date: str
    advancers: int
    decliners: int
    sectors: list[SectorTile]
