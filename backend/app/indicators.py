"""Technical indicators and per-stock statistics. Plain NumPy so the API and the static export agree exactly.

All functions take oldest-first arrays and return arrays of the same length, with NaN where there is not yet
enough history.
"""

from __future__ import annotations

import numpy as np


def sma(x: np.ndarray, n: int) -> np.ndarray:
    out = np.full(len(x), np.nan)
    if len(x) >= n:
        c = np.cumsum(np.insert(x.astype(float), 0, 0.0))
        out[n - 1:] = (c[n:] - c[:-n]) / n
    return out


def ema(x: np.ndarray, n: int) -> np.ndarray:
    """Exponential moving average seeded with the simple average of the first n values (as most charting tools do)."""
    out = np.full(len(x), np.nan)
    if len(x) < n:
        return out
    k = 2 / (n + 1)
    out[n - 1] = x[:n].mean()
    for i in range(n, len(x)):
        out[i] = x[i] * k + out[i - 1] * (1 - k)
    return out


def rsi(x: np.ndarray, n: int = 14) -> np.ndarray:
    """Wilder's relative strength index, 0 to 100."""
    out = np.full(len(x), np.nan)
    if len(x) <= n:
        return out
    d = np.diff(x.astype(float))
    gain, loss = np.maximum(d, 0), np.maximum(-d, 0)
    g, l = gain[:n].mean(), loss[:n].mean()
    for i in range(n, len(x)):
        if i > n:
            g = (g * (n - 1) + gain[i - 1]) / n
            l = (l * (n - 1) + loss[i - 1]) / n
        out[i] = 100.0 if l == 0 else 100 - 100 / (1 + g / l)
    return out


def macd(x: np.ndarray, fast: int = 12, slow: int = 26, signal: int = 9) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """MACD line, signal line and histogram."""
    line = ema(x, fast) - ema(x, slow)
    sig = np.full(len(x), np.nan)
    ok = np.flatnonzero(np.isfinite(line))
    if len(ok) >= signal:
        sig[ok] = ema(line[ok], signal)
    return line, sig, line - sig


def bollinger(x: np.ndarray, n: int = 20, k: float = 2.0) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """Middle (SMA), upper and lower bands at k population standard deviations."""
    mid = sma(x, n)
    sd = np.full(len(x), np.nan)
    if len(x) >= n:
        w = np.lib.stride_tricks.sliding_window_view(x.astype(float), n)
        sd[n - 1:] = w.std(axis=1)
    return mid, mid + k * sd, mid - k * sd


def ret(closes: np.ndarray, days: int) -> float | None:
    """Simple return over the last `days` trading days, or None if the history is shorter."""
    if len(closes) <= days:
        return None
    return float(closes[-1] / closes[-1 - days] - 1)


def stats(closes: np.ndarray, volumes: np.ndarray) -> dict:
    """The numbers the screener filters and sorts on."""
    r = np.diff(np.log(closes[-253:]))
    hi52, lo52 = float(closes[-252:].max()), float(closes[-252:].min())
    r14 = rsi(closes[-120:], 14)
    s50, s200 = sma(closes, 50), sma(closes, 200)
    return {
        "r1w": ret(closes, 5), "r1m": ret(closes, 21), "r3m": ret(closes, 63), "r1y": ret(closes, 252),
        "vol": float(r.std() * np.sqrt(252)) if len(r) > 20 else None,       # annualised volatility
        "avgvol": float(np.mean(volumes[-21:])) if len(volumes) else None,     # average daily shares, last month
        "hi52": hi52, "lo52": lo52,
        "off_hi": float(closes[-1] / hi52 - 1),
        "rsi": None if not np.isfinite(r14[-1]) else float(r14[-1]),
        "above50": bool(np.isfinite(s50[-1]) and closes[-1] > s50[-1]),
        "above200": bool(np.isfinite(s200[-1]) and closes[-1] > s200[-1]),
    }
