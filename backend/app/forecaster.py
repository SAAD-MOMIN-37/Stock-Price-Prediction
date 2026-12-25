"""TrendLens forecaster: loads the ONNX model and every company's prices once, then answers from memory."""

from __future__ import annotations

import json
from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path

import numpy as np
import onnxruntime as ort
import pandas as pd

from .features import HORIZON, LOOKBACK, calibrate, decode, load_closes, log_returns, make_inputs, market_returns, split_adjust


@dataclass(frozen=True)
class Company:
    symbol: str
    name: str
    sector: str
    dates: np.ndarray   # ISO date strings, oldest first
    closes: np.ndarray  # split-adjusted closing prices, same order


@dataclass(frozen=True)
class Range:
    low: np.ndarray   # 10th percentile price for each of the next HORIZON trading days
    mid: np.ndarray   # middle (median) price
    high: np.ndarray  # 90th percentile price


class Forecaster:
    def __init__(self, models_dir: Path):
        opts = ort.SessionOptions()
        opts.log_severity_level = 3
        self.session = ort.InferenceSession(str(models_dir / "trendlens.onnx"), opts, providers=["CPUExecutionProvider"])
        cal = json.loads((models_dir / "calibration.json").read_text())
        self.shrink, self.widen = float(cal["shrink"]), np.array(cal["widen"], dtype=float)
        self.report = json.loads((models_dir / "report.json").read_text())
        self.backtest = json.loads((models_dir / "backtest.json").read_text())

        wide = load_closes(models_dir / "prices.csv")
        info = pd.read_csv(models_dir / "securities.csv").set_index("Ticker symbol")
        dates = np.array(wide.index)
        closes = wide.to_numpy(dtype=float).copy()
        for j in range(closes.shape[1]):
            closes[:, j], _ = split_adjust(closes[:, j])
        self._ret = log_returns(closes)
        self._mkt = market_returns(self._ret)
        self._col = {s: j for j, s in enumerate(wide.columns)}

        self.companies: dict[str, Company] = {}
        for s, j in self._col.items():
            ok = np.isfinite(closes[:, j])
            if ok.sum() <= LOOKBACK or not ok[-1]:
                continue
            known = s in info.index
            self.companies[s] = Company(
                symbol=s,
                name=str(info.at[s, "Security"]) if known else s,
                sector=str(info.at[s, "GICS Sector"]) if known else "",
                dates=dates[ok],
                closes=closes[ok, j],
            )
        self._one = lru_cache(maxsize=1024)(lambda s: self.forecast_many([s])[s])

    def forecast(self, symbol: str) -> Range:
        """The full HORIZON-day range. Shorter horizons are prefixes of it."""
        return self._one(symbol)

    def forecast_many(self, symbols: list[str]) -> dict[str, Range]:
        """One model call for every company: used by the static export."""
        cols = np.array([self._col[s] for s in symbols])
        stock = self._ret[-LOOKBACK:, cols].T
        market = np.repeat(self._mkt[-LOOKBACK:][None, :], len(cols), axis=0)
        seq, scal, sigma = make_inputs(np.nan_to_num(stock), market)
        q = self.session.run(["q"], {"seq": seq, "scal": scal})[0]
        q = calibrate(q, self.shrink, self.widen)
        last = np.array([self.companies[s].closes[-1] for s in symbols])
        prices = decode(q, sigma, last)
        return {s: Range(prices[k, 0], prices[k, 1], prices[k, 2]) for k, s in enumerate(symbols)}

    @property
    def horizon(self) -> int:
        return HORIZON
