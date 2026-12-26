"""TrendLens forecaster: loads the ONNX model and every company's prices once, then answers from memory."""

from __future__ import annotations

import json
import logging
from dataclasses import dataclass, field
from functools import cached_property, lru_cache
from pathlib import Path

import numpy as np
import onnxruntime as ort
import pandas as pd

from . import indicators as ind
from .features import HORIZON, LOOKBACK, calibrate, decode, index_members, liquid, load_prices, log_returns, make_inputs, market_returns, needs_split_fix, split_adjust

log = logging.getLogger(__name__)


@dataclass(frozen=True)
class Company:
    symbol: str
    name: str
    sector: str
    industry: str
    dates: np.ndarray   # ISO date strings, oldest first
    open: np.ndarray
    high: np.ndarray
    low: np.ndarray
    close: np.ndarray   # split-adjusted, same order as dates
    volume: np.ndarray
    sp500: bool = True

    @property
    def closes(self) -> np.ndarray:  # kept for older callers
        return self.close


@dataclass(frozen=True)
class Range:
    low: np.ndarray   # 10th percentile price for each of the next HORIZON trading days
    mid: np.ndarray   # middle (median) price
    high: np.ndarray  # 90th percentile price


@dataclass
class Row:
    """One company's line in the screener."""
    symbol: str
    name: str
    sector: str
    industry: str
    last: float
    date: str
    stats: dict = field(default_factory=dict)
    low30: float = 0.0
    mid30: float = 0.0
    high30: float = 0.0

    @property
    def swing30(self) -> float:
        """Half the 30-day range as a share of today's price: the model's risk measure."""
        return (self.high30 - self.low30) / 2 / self.last


def _sources(data_dir: Path, models_dir: Path) -> tuple[Path, pd.DataFrame]:
    """Fresh OpenBB data if it has been downloaded, else the bundled 2010-2016 Kaggle files."""
    if (data_dir / "prices.parquet").exists():
        info = pd.read_csv(data_dir / "companies.csv", keep_default_na=False)  # "NA" is a real ticker
        return data_dir / "prices.parquet", info
    info = pd.read_csv(models_dir / "securities.csv").rename(columns={
        "Ticker symbol": "symbol", "Security": "name", "GICS Sector": "sector", "GICS Sub Industry": "industry"})
    return models_dir / "prices.csv", info[["symbol", "name", "sector", "industry"]]


class Forecaster:
    def __init__(self, models_dir: Path, data_dir: Path | None = None):
        opts = ort.SessionOptions()
        opts.log_severity_level = 3
        self.session = ort.InferenceSession(str(models_dir / "trendlens.onnx"), opts, providers=["CPUExecutionProvider"])
        cal = json.loads((models_dir / "calibration.json").read_text())
        self.shrink, self.widen = float(cal["shrink"]), np.array(cal["widen"], dtype=float)
        self.report = json.loads((models_dir / "report.json").read_text())
        self.backtest = json.loads((models_dir / "backtest.json").read_text())

        path, info = _sources(data_dir or models_dir.parent / "data", models_dir)
        log.info("prices from %s", path)
        info = info.set_index("symbol")
        long = load_prices(path)
        syms = sorted(long["symbol"].unique())
        long = long[long["symbol"].isin(liquid(long, set(np.array(syms)[index_members(syms, path)])))]
        wide = {k: long.pivot_table(index="date", columns="symbol", values=k).sort_index()
                for k in ("open", "high", "low", "close", "volume")}
        dates = np.array(wide["close"].index)
        closes = wide["close"].to_numpy(dtype=float).copy()
        factor = np.ones_like(closes)
        if needs_split_fix(path):
            raw = closes.copy()
            for j in range(closes.shape[1]):
                closes[:, j], _ = split_adjust(closes[:, j])
            with np.errstate(invalid="ignore", divide="ignore"):
                factor = closes / raw
        self._ret = log_returns(closes)
        self._mkt = market_returns(self._ret, index_members(list(wide["close"].columns), path))
        self._ret = np.clip(self._ret, -0.9, 0.9)  # same clip as training
        self._col = {s: j for j, s in enumerate(wide["close"].columns)}

        def col(k: str, j: int, ok: np.ndarray) -> np.ndarray:
            x = wide[k].to_numpy(dtype=float)[ok, j]
            return x if k == "volume" else x * factor[ok, j]

        self.companies: dict[str, Company] = {}
        for s, j in self._col.items():
            ok = np.isfinite(closes[:, j])
            if ok.sum() <= LOOKBACK or not ok[-1] or s not in info.index:
                continue  # too short, delisted before the last day, or no longer in the index
            vol = wide["volume"].to_numpy(dtype=float)[ok, j]
            self.companies[s] = Company(
                symbol=s, name=str(info.at[s, "name"]), sector=str(info.at[s, "sector"]),
                industry=str(info.at[s, "industry"]) if "industry" in info.columns else "",
                dates=dates[ok], close=closes[ok, j],
                open=np.where(np.isfinite(col("open", j, ok)), col("open", j, ok), closes[ok, j]),
                high=np.where(np.isfinite(col("high", j, ok)), col("high", j, ok), closes[ok, j]),
                low=np.where(np.isfinite(col("low", j, ok)), col("low", j, ok), closes[ok, j]),
                volume=np.nan_to_num(vol), sp500=bool(info.at[s, "sp500"]) if "sp500" in info.columns else True,
            )
        self.data_end = str(dates[-1])
        self._one = lru_cache(maxsize=1024)(lambda s: self.forecast_many([s])[s])

    def forecast(self, symbol: str) -> Range:
        """The full HORIZON-day range. Shorter horizons are prefixes of it."""
        return self._one(symbol)

    def forecast_many(self, symbols: list[str]) -> dict[str, Range]:
        """One model call for many companies: used by the screener and the static export."""
        cols = np.array([self._col[s] for s in symbols])
        stock = self._ret[-LOOKBACK:, cols].T
        market = np.repeat(self._mkt[-LOOKBACK:][None, :], len(cols), axis=0)
        seq, scal, sigma = make_inputs(np.nan_to_num(stock), market)
        # In pieces: thousands of companies at once would need several gigabytes inside the attention layers.
        q = np.concatenate([self.session.run(["q"], {"seq": seq[i:i + 256], "scal": scal[i:i + 256]})[0]
                            for i in range(0, len(cols), 256)])
        q = calibrate(q, self.shrink, self.widen)
        last = np.array([self.companies[s].close[-1] for s in symbols])
        prices = decode(q, sigma, last)
        return {s: Range(prices[k, 0], prices[k, 1], prices[k, 2]) for k, s in enumerate(symbols)}

    @cached_property
    def rows(self) -> list[Row]:
        """Every company with its screener numbers, computed once."""
        symbols = sorted(self.companies)
        ranges = self.forecast_many(symbols)
        out = []
        for s in symbols:
            c, r = self.companies[s], ranges[s]
            out.append(Row(symbol=s, name=c.name, sector=c.sector, industry=c.industry, last=float(c.close[-1]),
                           date=str(c.dates[-1]), stats=ind.stats(c.close, c.volume),
                           low30=float(r.low[29]), mid30=float(r.mid[29]), high30=float(r.high[29])))
        # Risk rank: 1 = the calmest company by the model's 30-day range, 100 = the most volatile.
        order = np.argsort(np.argsort([row.swing30 for row in out]))
        for row, k in zip(out, order):
            row.stats["risk"] = int(1 + 99 * k / max(len(out) - 1, 1))
        return out

    def one_day(self) -> dict[str, float]:
        """Return on the last trading day, for companies that traded that day."""
        return {s: float(c.close[-1] / c.close[-2] - 1) for s, c in self.companies.items()
                if len(c.close) > 1 and c.dates[-1] == self.data_end}

    def overview(self) -> dict:
        one_day = self.one_day()
        by: dict[str, list[Row]] = {}
        for r in self.rows:
            by.setdefault(r.sector, []).append(r)
        tiles = []
        for sector, rows in sorted(by.items()):
            # Name well-known movers: the wildest day in a sector is nearly always some tiny company's.
            big = [r for r in rows if self.companies[r.symbol].sp500] or rows
            d = sorted(big, key=lambda r: one_day.get(r.symbol, 0.0))
            tiles.append({
                "sector": sector, "companies": len(rows),
                "r1d": round(float(np.median([one_day.get(r.symbol, 0.0) for r in rows])), 4),
                "r1m": round(float(np.median([r.stats["r1m"] or 0.0 for r in rows])), 4),
                "swing30": round(float(np.median([r.swing30 for r in rows])), 4),
                "leaders": [r.symbol for r in d[::-1][:3]], "laggards": [r.symbol for r in d[:3]],
            })
        return {"date": self.data_end, "advancers": sum(v > 0 for v in one_day.values()),
                "decliners": sum(v < 0 for v in one_day.values()), "sectors": tiles}

    @property
    def horizon(self) -> int:
        return HORIZON
