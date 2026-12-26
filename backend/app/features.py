"""Data preparation shared by training and serving, so both see exactly the same inputs.

Prices -> split-adjusted closes -> daily log returns. A model input is the last LOOKBACK days of the company's
returns and of the market's average return, each divided by its own volatility over that window. The model
predicts three quantiles of the cumulative return for every horizon 1..HORIZON, in units of sigma * sqrt(h).
"""

from __future__ import annotations

from pathlib import Path

import numpy as np
import pandas as pd

LOOKBACK = 60
HORIZON = 60
QUANTILES = (0.1, 0.5, 0.9)

# Price ratios that mean a split (2-for-1 gives 1/2) or a reverse split, not a real move.
_SPLIT_RATIOS = np.array([1 / 2, 1 / 3, 1 / 4, 1 / 5, 1 / 7, 1 / 8, 1 / 10, 1 / 15, 1 / 20, 2 / 3, 2 / 5, 2, 3, 4, 5, 10])


def load_prices(path: Path) -> pd.DataFrame:
    """Long table of daily prices: date, symbol, open, high, low, close, volume (CSV or Parquet)."""
    p = pd.read_parquet(path) if path.suffix == ".parquet" else pd.read_csv(path)
    p["date"] = p["date"].astype(str).str[:10]
    return p


def load_closes(path: Path) -> pd.DataFrame:
    """Wide table of closing prices: one row per trading day, one column per ticker."""
    p = load_prices(path)
    return p.pivot_table(index="date", columns="symbol", values="close").sort_index()


MIN_DOLLAR_VOLUME = 1_000_000  # median daily traded value over the last year
MIN_PRICE = 1.0


def index_members(symbols: list[str], prices: Path) -> np.ndarray:
    """True for the S&P 500 members among symbols, read from companies.csv next to the prices. Files made before the
    all-stocks universe have no sp500 column and hold only the index, so every symbol counts."""
    f = Path(prices).with_name("companies.csv")
    if not f.exists():
        return np.ones(len(symbols), dtype=bool)
    c = pd.read_csv(f, keep_default_na=False)  # "NA" is a real ticker
    if "sp500" not in c.columns:
        return np.ones(len(symbols), dtype=bool)
    sp = set(c.loc[c["sp500"].astype(bool), "symbol"])
    return np.array([s in sp for s in symbols])


def liquid(long: pd.DataFrame, members: set[str] | None = None) -> set[str]:
    """Symbols that trade enough to forecast: over their last 250 sessions a median price of at least $1 and a median
    traded value of at least $1M a day. Index members always pass. Below that, prices jump on a handful of trades and a
    range says little."""
    recent = long.sort_values("date").groupby("symbol").tail(250)
    g = recent.assign(value=recent["close"] * recent["volume"]).groupby("symbol")
    ok = (g["close"].median() >= MIN_PRICE) & (g["value"].median() >= MIN_DOLLAR_VOLUME)
    return set(ok[ok].index) | (members or set())


def needs_split_fix(path: Path) -> bool:
    """The old Kaggle CSV is not split-adjusted; the OpenBB/Yahoo Parquet file already is.
    Running the split detector on adjusted data could mistake a real 33% fall for a 3:2 split."""
    return path.suffix != ".parquet"


def split_adjust(closes: np.ndarray) -> tuple[np.ndarray, int]:
    """Undo stock splits in one company's close series (NaN before listing is kept). Returns (adjusted, splits found)."""
    c = closes.astype(float).copy()
    with np.errstate(divide="ignore", invalid="ignore"):
        lr = np.log(c[1:] / c[:-1])
    factor = np.ones_like(c)
    found = 0
    # Scaling the days before a split leaves every other day-to-day ratio unchanged, so splits can be fixed independently.
    for i in np.flatnonzero(np.abs(np.nan_to_num(lr)) > 0.3):
        k = _SPLIT_RATIOS[np.argmin(np.abs(lr[i] - np.log(_SPLIT_RATIOS)))]
        if abs(lr[i] - np.log(k)) < 0.05:
            factor[: i + 1] *= k
            found += 1
    return c * factor, found


def log_returns(closes: np.ndarray) -> np.ndarray:
    """Daily log returns, same shape as closes; the first row and any gap are NaN."""
    r = np.full_like(closes, np.nan, dtype=np.float64)
    with np.errstate(divide="ignore", invalid="ignore"):
        r[1:] = np.log(closes[1:] / closes[:-1])
    return r


def market_returns(returns: np.ndarray, members: np.ndarray | None = None) -> np.ndarray:
    """Equal-weighted average return per day (shape: days). members: bool per column, the companies that define "the
    market" (the S&P 500). Without it every column counts, which is right only when the file holds the index alone:
    thousands of tiny listings would otherwise swamp the signal."""
    if members is not None and members.any():
        returns = returns[:, members]
    listed = np.isfinite(returns)
    total = np.where(listed, returns, 0.0).sum(axis=1)
    count = listed.sum(axis=1)
    return np.divide(total, count, out=np.zeros_like(total), where=count > 0)


def make_inputs(stock: np.ndarray, market: np.ndarray) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """Build model inputs from windows of returns.

    stock, market: (batch, LOOKBACK). Returns seq (batch, LOOKBACK, 2), scal (batch, 2), sigma (batch,).
    """
    sigma = np.maximum(stock.std(axis=1), 0.002)
    sigma_m = np.maximum(market.std(axis=1), 0.001)
    seq = np.stack([stock / sigma[:, None], market / sigma_m[:, None]], axis=-1).clip(-8, 8)
    scal = np.stack([np.log(sigma) + 4.0, np.log(sigma_m) + 4.5], axis=-1)
    return seq.astype(np.float32), scal.astype(np.float32), sigma


def horizon_scale(sigma: np.ndarray) -> np.ndarray:
    """sigma * sqrt(h) for h = 1..HORIZON, shape (batch, HORIZON)."""
    return sigma[:, None] * np.sqrt(np.arange(1, HORIZON + 1))[None, :]


def calibrate(q: np.ndarray, shrink: float = 1.0, widen: np.ndarray | None = None) -> np.ndarray:
    """Apply the calibration fitted on validation months: pull the middle towards 'no change' and stretch the range.

    q: (batch, 3, HORIZON) in sigma units. shrink in [0, 1]; widen: (HORIZON,) multipliers for the range.
    """
    widen = np.ones(q.shape[-1]) if widen is None else np.asarray(widen)
    mid = q[:, 1] * shrink
    low = mid - (q[:, 1] - q[:, 0]) * widen[None, :]
    high = mid + (q[:, 2] - q[:, 1]) * widen[None, :]
    return np.stack([low, mid, high], axis=1)


def decode(q: np.ndarray, sigma: np.ndarray, last_close: np.ndarray) -> np.ndarray:
    """Model output (batch, 3, HORIZON) in sigma units -> prices (batch, 3, HORIZON): low, middle, high."""
    cum = q * horizon_scale(sigma)[:, None, :]
    return last_close[:, None, None] * np.exp(cum)
