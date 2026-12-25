"""Train TrendLens: one GRU for all 501 companies that predicts a 60-day price range.

    python train.py --prices ../backend/models/prices.csv --out ../backend/models

Time-based split, so the test months were never seen while training or tuning:
    train  forecasts whose 60-day window ends by 31 Dec 2015
    val    forecasts made in 2016 whose window ends by 30 Jun 2016 (picks the number of epochs)
    test   forecasts made from 1 Jul 2016 whose window ends by 30 Dec 2016 (reported once)

Then the same recipe is refit on every window up to 30 Dec 2016 for the live forecast.

Writes:
    trendlens.onnx  the refit model: inputs seq (B, 60, 2) and scal (B, 2), output q (B, 3, 60)
    calibration.json  how far to pull the middle towards "no change" and stretch the range (fitted on validation)
    report.json     test results by horizon against the "no change" baseline
    backtest.json   per company: the held-out model's forecast made 60 trading days before the data ends, and what happened
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

import numpy as np
import torch
import torch.nn as nn

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "backend"))
from app.features import HORIZON, LOOKBACK, QUANTILES, calibrate, decode, load_closes, log_returns, make_inputs, market_returns, split_adjust  # noqa: E402

DEV = "cuda" if torch.cuda.is_available() else "cpu"


class Net(nn.Module):
    """GRU over 60 days of (stock, market) returns, then a head that outputs low/middle/high for 60 horizons."""

    def __init__(self, hidden: int = 96):
        super().__init__()
        self.gru = nn.GRU(2, hidden, num_layers=2, batch_first=True, dropout=0.1)
        self.head = nn.Sequential(nn.Linear(hidden + 2, 256), nn.GELU(), nn.Dropout(0.1), nn.Linear(256, 3 * HORIZON))

    def forward(self, seq: torch.Tensor, scal: torch.Tensor) -> torch.Tensor:
        _, h = self.gru(seq)
        o = self.head(torch.cat([h[-1], scal], dim=1)).view(-1, 3, HORIZON)
        mid = o[:, 1]
        # Low and high are offsets from the middle, so the three never cross.
        return torch.stack([mid - nn.functional.softplus(o[:, 0]), mid, mid + nn.functional.softplus(o[:, 2])], dim=1)


def pinball(pred: torch.Tensor, y: torch.Tensor) -> torch.Tensor:
    q = torch.tensor(QUANTILES, device=pred.device).view(1, 3, 1)
    e = y[:, None, :] - pred
    return torch.maximum(q * e, (q - 1) * e).mean()


class Data:
    def __init__(self, prices: Path):
        wide = load_closes(prices)
        self.dates = np.array(wide.index)
        self.symbols = list(wide.columns)
        closes = wide.to_numpy(dtype=float).copy()
        splits = 0
        for j in range(closes.shape[1]):
            closes[:, j], n = split_adjust(closes[:, j])
            splits += n
        self.closes = closes
        self.ret = log_returns(closes)
        self.mkt = market_returns(self.ret)
        print(f"{len(self.symbols)} companies, {len(self.dates)} days ({self.dates[0]} to {self.dates[-1]}), {splits} splits undone")
        # ok[t, s]: a full input window ending at day t and a full 60-day future after it.
        fin = np.isfinite(self.ret).astype(np.int32)
        c = np.vstack([np.zeros((1, fin.shape[1]), np.int32), np.cumsum(fin, axis=0)])
        T = len(self.dates)
        self.ok_in = np.zeros_like(fin, dtype=bool)
        self.ok_out = np.zeros_like(fin, dtype=bool)
        t = np.arange(T)
        a = t - LOOKBACK + 1
        good = a >= 1
        self.ok_in[good] = (c[t[good] + 1] - c[a[good]]) == LOOKBACK
        b = t + HORIZON
        good = b < T
        self.ok_out[good] = (c[b[good] + 1] - c[t[good] + 1]) == HORIZON

    def day(self, iso: str, side: str = "left") -> int:
        return int(np.searchsorted(self.dates, iso, side=side))

    def pairs(self, t_from: int, t_to: int, step: int = 1) -> np.ndarray:
        """(t, s) for every forecast made on day t in [t_from, t_to] with complete data."""
        ts = np.arange(max(t_from, LOOKBACK), t_to + 1, step)
        tt, ss = np.nonzero(self.ok_in[ts] & self.ok_out[ts])
        return np.stack([ts[tt], ss], axis=1)

    def batch(self, p: np.ndarray, with_target: bool = True):
        t, s = p[:, 0], p[:, 1]
        win = t[:, None] + np.arange(-LOOKBACK + 1, 1)[None, :]
        seq, scal, sigma = make_inputs(self.ret[win, s[:, None]], self.mkt[win])
        if not with_target:
            return seq, scal, sigma, None
        fut = t[:, None] + np.arange(1, HORIZON + 1)[None, :]
        cum = np.cumsum(self.ret[fut, s[:, None]], axis=1)
        y = cum / (sigma[:, None] * np.sqrt(np.arange(1, HORIZON + 1))[None, :])
        return seq, scal, sigma, y.astype(np.float32)


def run(model: Net, d: Data, p: np.ndarray, bs: int = 4096) -> np.ndarray:
    model.eval()
    out = []
    with torch.no_grad():
        for i in range(0, len(p), bs):
            seq, scal, _, _ = d.batch(p[i:i + bs], with_target=False)
            out.append(model(torch.from_numpy(seq).to(DEV), torch.from_numpy(scal).to(DEV)).cpu().numpy())
    return np.concatenate(out)


def val_loss(model: Net, d: Data, p: np.ndarray) -> float:
    q = run(model, d, p)
    _, _, _, y = d.batch(p)
    return float(pinball(torch.from_numpy(q), torch.from_numpy(y)))


def train(d: Data, train_p: np.ndarray, epochs: int, val_p: np.ndarray | None = None, seed: int = 37, bs: int = 1024, lr: float = 2e-3):
    torch.manual_seed(seed)
    rng = np.random.default_rng(seed)
    model = Net().to(DEV)
    opt = torch.optim.AdamW(model.parameters(), lr=lr, weight_decay=1e-4)
    steps = epochs * (len(train_p) // bs)
    sched = torch.optim.lr_scheduler.OneCycleLR(opt, max_lr=lr, total_steps=max(steps, 1), pct_start=0.1)
    history = []
    for ep in range(epochs):
        model.train()
        order = rng.permutation(len(train_p))
        tot = 0.0
        for k in range(len(train_p) // bs):
            seq, scal, _, y = d.batch(train_p[order[k * bs:(k + 1) * bs]])
            loss = pinball(model(torch.from_numpy(seq).to(DEV), torch.from_numpy(scal).to(DEV)), torch.from_numpy(y).to(DEV))
            opt.zero_grad()
            loss.backward()
            nn.utils.clip_grad_norm_(model.parameters(), 1.0)
            opt.step()
            sched.step()
            tot += loss.item()
        v = val_loss(model, d, val_p) if val_p is not None else None
        history.append(v)
        print(f"epoch {ep + 1}/{epochs}  train {tot / max(1, len(train_p) // bs):.4f}" + (f"  val {v:.4f}" if v is not None else ""))
    return model, history


Z90 = 1.2816  # 90th percentile of a normal distribution


def simple_rule(n: int) -> np.ndarray:
    """The baseline range: today's price, plus or minus 1.28 times recent volatility times sqrt(days). Same units as the model."""
    q = np.zeros((n, 3, HORIZON), np.float32)
    q[:, 0], q[:, 2] = -Z90, Z90
    return q


def fit_calibration(q: np.ndarray, d: Data, p: np.ndarray, target: float = 0.8) -> dict:
    """On validation months: how far to pull the middle towards 'no change', and how much to stretch the range
    so that it holds the real price `target` of the time at every horizon."""
    _, _, sigma, y = d.batch(p)
    t, s = p[:, 0], p[:, 1]
    last = d.closes[t, s]
    fut = t[:, None] + np.arange(1, HORIZON + 1)[None, :]
    actual = d.closes[fut, s[:, None]]
    errs = {a: float(np.abs(decode(calibrate(q, a), sigma, last)[:, 1] / actual - 1).mean()) for a in np.round(np.arange(0, 1.01, 0.05), 2)}
    shrink = float(min(errs, key=errs.get))
    mid = q[:, 1] * shrink
    below = (mid - y) / np.maximum(q[:, 1] - q[:, 0], 1e-6)
    above = (y - mid) / np.maximum(q[:, 2] - q[:, 1], 1e-6)
    need = np.maximum(np.maximum(below, above), 0)   # stretch each forecast would need to hold its real price
    widen = np.quantile(need, target, axis=0)
    widen = np.convolve(np.pad(widen, 2, mode="edge"), np.ones(5) / 5, mode="valid")  # smooth across horizons
    return {"shrink": shrink, "widen": [round(float(x), 4) for x in widen], "target_inside": target}


def evaluate(q: np.ndarray, d: Data, p: np.ndarray, cal: dict | None = None) -> dict:
    """Compare the middle forecast with the 'no change' baseline, and check how often the range holds the real price."""
    if cal:
        q = calibrate(q, cal["shrink"], np.array(cal["widen"]))
    _, _, sigma, _ = d.batch(p)
    t, s = p[:, 0], p[:, 1]
    last = d.closes[t, s]
    prices = decode(q, sigma, last)
    fut = t[:, None] + np.arange(1, HORIZON + 1)[None, :]
    actual = d.closes[fut, s[:, None]]
    err_model = np.abs(prices[:, 1] / actual - 1)
    err_naive = np.abs(last[:, None] / actual - 1)
    inside = (actual >= prices[:, 0]) & (actual <= prices[:, 2])
    width = (prices[:, 2] - prices[:, 0]) / last[:, None]
    lo, hi = prices[:, 0], prices[:, 2]
    # Interval score: range width plus a penalty for each miss (lower is better). Rewards narrow ranges that still hold.
    score = ((hi - lo) + 10 * np.maximum(lo - actual, 0) + 10 * np.maximum(actual - hi, 0)) / last[:, None]
    up_pred = prices[:, 1] > last[:, None]
    up_real = actual > last[:, None]
    by_h = {}
    for h in (1, 5, 10, 20, 30, 40, 50, 60):
        i = h - 1
        by_h[str(h)] = {
            "model_error": float(err_model[:, i].mean()),
            "no_change_error": float(err_naive[:, i].mean()),
            "inside_range": float(inside[:, i].mean()),
            "range_width": float(np.median(width[:, i])),
            "direction_right": float((up_pred[:, i] == up_real[:, i]).mean()),
            "range_score": float(score[:, i].mean()),
        }
    return {
        "forecasts": int(len(p)),
        "companies": int(len(np.unique(s))),
        "origins": [str(d.dates[t.min()]), str(d.dates[t.max()])],
        "model_error": float(err_model.mean()),
        "no_change_error": float(err_naive.mean()),
        "inside_range": float(inside.mean()),
        "range_width": float(np.median(width)),
        "range_score": float(score.mean()),
        "by_horizon": by_h,
    }


def export_onnx(model: Net, path: Path) -> None:
    model = model.cpu().eval()
    seq, scal = torch.zeros(1, LOOKBACK, 2), torch.zeros(1, 2)
    torch.onnx.export(model, (seq, scal), str(path), input_names=["seq", "scal"], output_names=["q"],
                      dynamic_axes={"seq": {0: "b"}, "scal": {0: "b"}, "q": {0: "b"}}, opset_version=17, dynamo=False)


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--prices", default="../backend/models/prices.csv")
    ap.add_argument("--out", default="../backend/models")
    ap.add_argument("--epochs", type=int, default=8)
    a = ap.parse_args()
    out = Path(a.out)
    d = Data(Path(a.prices))
    T = len(d.dates)
    end_train = d.day("2016-01-01") - 1 - HORIZON          # last origin whose window ends in 2015
    val_from, val_to = d.day("2016-01-01"), d.day("2016-07-01") - 1 - HORIZON
    test_from, test_to = d.day("2016-07-01"), T - 1 - HORIZON
    train_p = d.pairs(0, end_train)
    val_p = d.pairs(val_from, val_to)
    test_p = d.pairs(test_from, test_to)
    print(f"train {len(train_p):,}  val {len(val_p):,}  test {len(test_p):,} forecasts")

    # 1. Pick the epoch count on validation.
    _, hist = train(d, train_p, a.epochs, val_p)
    best = int(np.argmin(hist)) + 1
    print("best epochs", best)

    # 2. Held-out model: same recipe on the training windows only. Calibrated on validation, scored once on test.
    hold, _ = train(d, train_p, best)
    q_val, q_test = run(hold, d, val_p), run(hold, d, test_p)
    cal = fit_calibration(q_val, d, val_p)
    print("calibration: shrink", cal["shrink"], "widen", cal["widen"][0], "->", cal["widen"][-1])
    raw = evaluate(q_test, d, test_p)
    report = evaluate(q_test, d, test_p, cal)
    # The same calibration recipe applied to the simple volatility rule, scored on the same test forecasts.
    cal_rule = fit_calibration(simple_rule(len(val_p)), d, val_p)
    rule = evaluate(simple_rule(len(test_p)), d, test_p, cal_rule)
    report["simple_rule"] = {k: rule[k] for k in ("inside_range", "range_width", "range_score")}
    report["simple_rule"]["by_horizon"] = {h: {k: v[k] for k in ("inside_range", "range_width", "range_score")} for h, v in rule["by_horizon"].items()}
    print("simple rule", {k: round(v, 4) for k, v in report["simple_rule"].items() if k != "by_horizon"},
          "model", {k: round(report[k], 4) for k in ("inside_range", "range_width", "range_score")})
    report.update({"epochs": best, "lookback": LOOKBACK, "horizon": HORIZON, "quantiles": list(QUANTILES),
                   "train_forecasts": int(len(train_p)), "val_forecasts": int(len(val_p)), "data_end": str(d.dates[-1]),
                   "before_calibration": {k: raw[k] for k in ("model_error", "no_change_error", "inside_range")},
                   "calibration": {"shrink": cal["shrink"]}})
    print(json.dumps({k: v for k, v in report.items() if k != "by_horizon"}, indent=1))
    for h, v in report["by_horizon"].items():
        print(h, {k: round(x, 4) for k, x in v.items()})

    # Per-company look-back: the forecast made HORIZON days before the data ends, against what happened.
    t0 = T - 1 - HORIZON
    bt_p = np.array([[t0, j] for j in range(len(d.symbols)) if d.ok_in[t0, j] and d.ok_out[t0, j]])
    q = calibrate(run(hold, d, bt_p), cal["shrink"], np.array(cal["widen"]))
    _, _, sigma, _ = d.batch(bt_p)
    prices = decode(q, sigma, d.closes[t0, bt_p[:, 1]])
    backtest = {"origin": str(d.dates[t0]), "dates": [str(x) for x in d.dates[t0 + 1:t0 + 1 + HORIZON]], "companies": {}}
    for k, (_, j) in enumerate(bt_p):
        backtest["companies"][d.symbols[j]] = {
            "last": round(float(d.closes[t0, j]), 2),
            "low": [round(float(x), 2) for x in prices[k, 0]],
            "mid": [round(float(x), 2) for x in prices[k, 1]],
            "high": [round(float(x), 2) for x in prices[k, 2]],
            "actual": [round(float(x), 2) for x in d.closes[t0 + 1:t0 + 1 + HORIZON, j]],
        }

    # 3. Live model: the same recipe on every complete window.
    final, _ = train(d, d.pairs(0, T - 1 - HORIZON), best)
    out.mkdir(parents=True, exist_ok=True)
    export_onnx(final, out / "trendlens.onnx")
    (out / "report.json").write_text(json.dumps(report, indent=1))
    (out / "calibration.json").write_text(json.dumps(cal, indent=1))
    (out / "backtest.json").write_text(json.dumps(backtest, separators=(",", ":")))
    print("wrote", out / "trendlens.onnx")


if __name__ == "__main__":
    main()
