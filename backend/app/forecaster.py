"""GRU + LSTM forecaster: loads the model and every company's data once, then answers from memory."""

from __future__ import annotations

import os
import pickle
from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path

os.environ.setdefault("TF_CPP_MIN_LOG_LEVEL", "2")

import keras  # noqa: E402
import numpy as np  # noqa: E402
import pandas as pd  # noqa: E402

from .config import MAX_DAYS  # noqa: E402


@dataclass(frozen=True)
class Company:
    symbol: str
    name: str
    sector: str
    dates: np.ndarray   # ISO date strings, oldest first
    closes: np.ndarray  # closing prices, same order


class Forecaster:
    def __init__(self, models_dir: Path):
        self.model = keras.models.load_model(str(models_dir / "stock_model.h5"), compile=False)
        with (models_dir / "company_scalers.pkl").open("rb") as fh:
            self.scalers = pickle.load(fh)
        with (models_dir / "n_steps.pkl").open("rb") as fh:
            self.n_steps = int(pickle.load(fh))
        info = pd.read_csv(models_dir / "securities.csv").set_index("Ticker symbol")
        prices = pd.read_csv(models_dir / "prices.csv", usecols=["date", "symbol", "close"])
        prices["date"] = prices["date"].astype(str).str[:10]
        self.companies: dict[str, Company] = {}
        for symbol, rows in prices[prices.symbol.isin(self.scalers)].groupby("symbol"):
            rows = rows.sort_values("date")
            known = symbol in info.index
            self.companies[symbol] = Company(
                symbol=symbol,
                name=str(info.at[symbol, "Security"]) if known else symbol,
                sector=str(info.at[symbol, "GICS Sector"]) if known else "",
                dates=rows["date"].to_numpy(),
                closes=rows["close"].to_numpy(dtype=float),
            )
        self._forecast = lru_cache(maxsize=1024)(self._run)

    def forecast(self, symbol: str) -> np.ndarray:
        """The full MAX_DAYS forecast. Shorter horizons are prefixes of it, because each day feeds the next."""
        return self._forecast(symbol)

    def forecast_many(self, symbols: list[str]) -> dict[str, np.ndarray]:
        """Batched version used by the static export: one model call per day for every company."""
        windows = np.stack([self._window(s) for s in symbols])
        out = self._roll(windows)
        return {s: self.scalers[s].inverse_transform(out[k].reshape(-1, 1))[:, 0] for k, s in enumerate(symbols)}

    def _window(self, symbol: str) -> np.ndarray:
        closes = self.companies[symbol].closes.reshape(-1, 1)
        return self.scalers[symbol].transform(closes)[-self.n_steps:].reshape(1, self.n_steps)

    def _roll(self, windows: np.ndarray) -> np.ndarray:
        cur = windows.astype("float32").copy()  # (batch, 1, n_steps), the shape the model was trained on
        preds = np.empty((cur.shape[0], MAX_DAYS), dtype="float32")
        for day in range(MAX_DAYS):
            p = np.asarray(self.model(cur, training=False))[:, 0]
            preds[:, day] = p
            cur = np.roll(cur, -1, axis=2)
            cur[:, 0, -1] = p
        return preds

    def _run(self, symbol: str) -> np.ndarray:
        scaled = self._roll(self._window(symbol)[None, ...])[0]
        return self.scalers[symbol].inverse_transform(scaled.reshape(-1, 1))[:, 0]
