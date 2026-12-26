"""Train TrendLens: one model for every liquid US stock that predicts a 60-day price range.

    python train.py --prices ../backend/data/prices.parquet --out ../backend/models

Time-based split, counted back from the last day in the data, so the test months were never seen while training or tuning:
    train  forecasts whose 60-day window ends before the validation start (12 months before the end)
    val    forecasts made in the 6 months after that, whose window ends before the test start
    test   forecasts made in the last 6 months whose window ends by the last day (reported once)

Then the same recipe is refit on every complete window for the live forecast.

Writes:
    trendlens.onnx  the refit model: inputs seq (B, 60, 2) and scal (B, 2), output q (B, 3, 60)
    calibration.json  how far to pull the middle towards "no change" and stretch the range (fitted on validation)
    report.json     test results by horizon against the "no change" baseline
    backtest.json   per company: the held-out model's forecast made 60 trading days before the data ends, and what happened
"""

from __future__ import annotations

import argparse
import json
import time
import sys
from pathlib import Path

import numpy as np
import torch
import torch.nn as nn

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "backend"))
from app.features import HORIZON, LOOKBACK, QUANTILES, calibrate, decode, index_members, liquid, load_prices, log_returns, make_inputs, market_returns, needs_split_fix, split_adjust  # noqa: E402

DEV = "cuda" if torch.cuda.is_available() else "cpu"


class Head(nn.Module):
    """Shared output: low/middle/high for every horizon. Low and high are offsets from the middle, so they never cross."""

    def __init__(self, width: int, dropout: float = 0.1, hidden: int = 256):
        super().__init__()
        self.mlp = nn.Sequential(nn.Linear(width + 2, hidden), nn.GELU(), nn.Dropout(dropout), nn.Linear(hidden, 3 * HORIZON))

    def forward(self, z: torch.Tensor, scal: torch.Tensor) -> torch.Tensor:
        o = self.mlp(torch.cat([z, scal], dim=1)).view(-1, 3, HORIZON)
        mid = o[:, 1]
        return torch.stack([mid - nn.functional.softplus(o[:, 0]), mid, mid + nn.functional.softplus(o[:, 2])], dim=1)


class GRUNet(nn.Module):
    """Stacked GRU over 60 days of (stock, market) returns."""

    def __init__(self, hidden: int = 96, layers: int = 2, dropout: float = 0.1):
        super().__init__()
        self.rnn = nn.GRU(2, hidden, num_layers=layers, batch_first=True, dropout=dropout if layers > 1 else 0.0)
        self.head = Head(hidden, dropout)

    def forward(self, seq, scal):
        _, h = self.rnn(seq)
        return self.head(h[-1], scal)


class LSTMNet(GRUNet):
    """Same shape as the GRU, with LSTM cells."""

    def __init__(self, hidden: int = 96, layers: int = 2, dropout: float = 0.1):
        super().__init__(hidden, layers, dropout)
        self.rnn = nn.LSTM(2, hidden, num_layers=layers, batch_first=True, dropout=dropout if layers > 1 else 0.0)

    def forward(self, seq, scal):
        _, (h, _) = self.rnn(seq)
        return self.head(h[-1], scal)


class TCNNet(nn.Module):
    """Dilated causal convolutions with residual connections, then the last step and the window average."""

    def __init__(self, ch: int = 64, levels: int = 5, dropout: float = 0.1):
        super().__init__()
        self.inp = nn.Conv1d(2, ch, 1)
        self.blocks = nn.ModuleList()
        for i in range(levels):
            dil = 2 ** i
            self.blocks.append(nn.Sequential(nn.ConstantPad1d((2 * dil, 0), 0.0), nn.Conv1d(ch, ch, 3, dilation=dil), nn.GELU(), nn.Dropout(dropout)))
        self.head = Head(2 * ch, dropout)

    def forward(self, seq, scal):
        h = self.inp(seq.transpose(1, 2))
        for blk in self.blocks:
            h = h + blk(h)
        return self.head(torch.cat([h[:, :, -1], h.mean(dim=2)], dim=1), scal)


class TransformerNet(nn.Module):
    """Transformer encoder with learned positions; the last day's token and the average are read out."""

    def __init__(self, d: int = 64, layers: int = 2, heads: int = 4, ff: int = 128, dropout: float = 0.1):
        super().__init__()
        self.inp = nn.Linear(2, d)
        self.pos = nn.Parameter(torch.zeros(1, LOOKBACK, d))
        layer = nn.TransformerEncoderLayer(d, heads, ff, dropout=dropout, batch_first=True, norm_first=True)
        self.enc = nn.TransformerEncoder(layer, layers, enable_nested_tensor=False)
        self.head = Head(2 * d, dropout)

    def forward(self, seq, scal):
        h = self.enc(self.inp(seq) + self.pos)
        return self.head(torch.cat([h[:, -1], h.mean(dim=1)], dim=1), scal)


class Ensemble(nn.Module):
    """Average of several trained models' low/middle/high. Exported as one ONNX graph."""

    def __init__(self, members: list[nn.Module]):
        super().__init__()
        self.members = nn.ModuleList(members)

    def forward(self, seq, scal):
        return torch.stack([m(seq, scal) for m in self.members]).mean(dim=0)


ARCHS = {"gru": GRUNet, "lstm": LSTMNet, "tcn": TCNNet, "transformer": TransformerNet}
Net = GRUNet


def build(spec: dict) -> nn.Module:
    """spec: {"arch": "transformer", "d": 128, "layers": 4, ...}; training keys (lr, epochs) are ignored here."""
    kw = {k: v for k, v in spec.items() if k not in ("arch", "lr", "epochs", "max_epochs", "name", "wd", "seed")}
    return ARCHS[spec["arch"]](**kw)


def pinball(pred: torch.Tensor, y: torch.Tensor) -> torch.Tensor:
    q = torch.tensor(QUANTILES, device=pred.device).view(1, 3, 1)
    e = y[:, None, :] - pred
    return torch.maximum(q * e, (q - 1) * e).mean()


class Data:
    def __init__(self, prices: Path):
        long = load_prices(prices)
        sp = set(np.array(sorted(long["symbol"].unique()))[index_members(sorted(long["symbol"].unique()), prices)])
        keep = liquid(long, sp)
        dropped = long["symbol"].nunique() - len(keep)
        long = long[long["symbol"].isin(keep)]
        wide = long.pivot_table(index="date", columns="symbol", values="close").sort_index()
        self.dates = np.array(wide.index)
        self.symbols = list(wide.columns)
        self.members = index_members(self.symbols, prices)
        closes = wide.to_numpy(dtype=float).copy()
        splits = 0
        if needs_split_fix(prices):
            for j in range(closes.shape[1]):
                closes[:, j], n = split_adjust(closes[:, j])
                splits += n
        self.closes = closes
        self.ret = log_returns(closes)
        self.mkt = market_returns(self.ret, self.members)
        # Clip daily moves at ±150% (log): a bad print or an unadjusted reverse split would otherwise dominate a target.
        self.ret = np.clip(self.ret, -0.9, 0.9)
        print(f"{dropped} thinly traded symbols left out; {int(self.members.sum())} index members define the market")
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

    def on_gpu(self) -> bool:
        """Copy returns to the GPU once, so batches are cut there instead of in NumPy. With thousands of companies the
        CPU otherwise becomes the bottleneck. Same formulas as make_inputs, in float32."""
        if not str(DEV).startswith("cuda"):
            return False
        if not hasattr(self, "_r"):
            self._r = torch.from_numpy(np.nan_to_num(self.ret).astype(np.float32)).to(DEV)
            self._m = torch.from_numpy(self.mkt.astype(np.float32)).to(DEV)
            self._lb = torch.arange(-LOOKBACK + 1, 1, device=DEV)
            self._hz = torch.arange(1, HORIZON + 1, device=DEV)
        return True

    def tbatch(self, p: torch.Tensor, with_target: bool = True):
        t, s = p[:, 0], p[:, 1]
        win = t[:, None] + self._lb
        st, mk = self._r[win, s[:, None]], self._m[win]
        sig = st.std(1, unbiased=False).clamp_min(0.002)
        sm = mk.std(1, unbiased=False).clamp_min(0.001)
        seq = torch.stack([st / sig[:, None], mk / sm[:, None]], -1).clamp(-8, 8)
        scal = torch.stack([sig.log() + 4.0, sm.log() + 4.5], -1)
        if not with_target:
            return seq, scal, None
        fut = t[:, None] + self._hz
        y = self._r[fut, s[:, None]].cumsum(1) / (sig[:, None] * self._hz.float().sqrt())
        return seq, scal, y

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


def run(model: nn.Module, d: Data, p: np.ndarray, bs: int = 4096) -> np.ndarray:
    model.eval()
    out = []
    with torch.no_grad():
        if d.on_gpu():
            pt = torch.from_numpy(p).to(DEV)
            for i in range(0, len(p), bs):
                seq, scal, _ = d.tbatch(pt[i:i + bs], with_target=False)
                out.append(model(seq, scal).cpu().numpy())
            return np.concatenate(out)
        for i in range(0, len(p), bs):
            seq, scal, _, _ = d.batch(p[i:i + bs], with_target=False)
            out.append(model(torch.from_numpy(seq).to(DEV), torch.from_numpy(scal).to(DEV)).cpu().numpy())
    return np.concatenate(out)


def val_loss(model: nn.Module, d: Data, p: np.ndarray) -> float:
    q = run(model, d, p)
    _, _, _, y = d.batch(p)
    return float(pinball(torch.from_numpy(q), torch.from_numpy(y)))


def train(d: Data, train_p: np.ndarray, epochs: int, val_p: np.ndarray | None = None, seed: int = 37, bs: int = 1024, lr: float = 2e-3,
          arch: str = "gru", spec: dict | None = None, patience: int = 0):
    """Train one model. With val_p and patience > 0, stop after `patience` epochs without a better validation loss
    and return the best epoch's weights."""
    spec = spec or {"arch": arch}
    seed, lr = spec.get("seed", seed), spec.get("lr", lr)
    torch.manual_seed(seed)
    rng = np.random.default_rng(seed)
    model = build(spec).to(DEV)
    opt = torch.optim.AdamW(model.parameters(), lr=lr, weight_decay=spec.get("wd", 1e-4))
    steps = epochs * (len(train_p) // bs)
    sched = torch.optim.lr_scheduler.OneCycleLR(opt, max_lr=lr, total_steps=max(steps, 1), pct_start=0.1)
    history = []
    gpu = d.on_gpu()
    pt = torch.from_numpy(train_p).to(DEV) if gpu else None
    for ep in range(epochs):
        model.train()
        order = rng.permutation(len(train_p))
        tot = 0.0
        t0 = time.time()
        for k in range(len(train_p) // bs):
            idx = order[k * bs:(k + 1) * bs]
            if gpu:
                seq, scal, y = d.tbatch(pt[torch.from_numpy(idx).to(DEV)])
            else:
                seq, scal, _, yn = d.batch(train_p[idx])
                seq, scal, y = torch.from_numpy(seq).to(DEV), torch.from_numpy(scal).to(DEV), torch.from_numpy(yn).to(DEV)
            loss = pinball(model(seq, scal), y)
            opt.zero_grad()
            loss.backward()
            nn.utils.clip_grad_norm_(model.parameters(), 1.0)
            opt.step()
            sched.step()
            tot += loss.detach()
        tot = float(tot)
        v = val_loss(model, d, val_p) if val_p is not None else None
        history.append(v)
        print(f"epoch {ep + 1}/{epochs}  train {tot / max(1, len(train_p) // bs):.4f}" + (f"  val {v:.4f}" if v is not None else "")
              + f"  {(time.time() - t0) / 60:.1f} min", flush=True)
        if patience and v is not None:
            if v <= min(history):
                best_state = {k: t.detach().clone() for k, t in model.state_dict().items()}
            elif ep - int(np.argmin(history)) >= patience:
                break
    if patience and val_p is not None:
        model.load_state_dict(best_state)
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


def export_onnx(model: nn.Module, path: Path) -> None:
    model = model.cpu().eval()
    seq, scal = torch.zeros(1, LOOKBACK, 2), torch.zeros(1, 2)
    torch.onnx.export(model, (seq, scal), str(path), input_names=["seq", "scal"], output_names=["q"],
                      dynamic_axes={"seq": {0: "b"}, "scal": {0: "b"}, "q": {0: "b"}}, opset_version=17, dynamo=False)


def fit(d: Data, p: np.ndarray, members: list[dict], stride_note: str = "") -> nn.Module:
    """Train every member of a config on the same windows; one member is returned as is, several as an Ensemble."""
    models = []
    for m in members:
        print("training", m.get("name", m["arch"]), stride_note, flush=True)
        model, _ = train(d, p, int(m["epochs"]), spec=m)
        models.append(model.eval())
    return models[0] if len(models) == 1 else Ensemble(models).to(DEV)


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--prices", default="../backend/data/prices.parquet")
    ap.add_argument("--out", default="../backend/models")
    ap.add_argument("--epochs", type=int, default=8)
    ap.add_argument("--archs", default=",".join(ARCHS), help="architectures to compare on validation")
    ap.add_argument("--stride", type=int, default=2, help="use every n-th day as a forecast origin when training")
    ap.add_argument("--val-months", type=int, default=12, help="validation length; picks the model and fits the calibration")
    ap.add_argument("--test-months", type=int, default=6)
    ap.add_argument("--config", default="", help="model_config.json from tune.py: train that model or ensemble, skip the comparison")
    ap.add_argument("--quick", default="", help="ARCH:EPOCHS to skip the comparison, e.g. transformer:1")
    a = ap.parse_args()
    out = Path(a.out)
    d = Data(Path(a.prices))
    T = len(d.dates)
    end = np.datetime64(d.dates[-1])
    test_start = str(end - np.timedelta64(round(a.test_months * 30.44), "D"))
    val_start = str(np.datetime64(test_start) - np.timedelta64(round(a.val_months * 30.44), "D"))
    print("validation from", val_start, "test from", test_start, "data ends", d.dates[-1])
    end_train = d.day(val_start) - 1 - HORIZON           # last origin whose window ends before validation
    val_from, val_to = d.day(val_start), d.day(test_start) - 1 - HORIZON
    test_from, test_to = d.day(test_start), T - 1 - HORIZON
    train_p = d.pairs(0, end_train, a.stride)
    val_p = d.pairs(val_from, val_to)
    test_p = d.pairs(test_from, test_to)
    print(f"train {len(train_p):,}  val {len(val_p):,}  test {len(test_p):,} forecasts")

    # 1. Pick the architecture and epoch count on validation (pinball loss). The test months are not looked at.
    selection = {}
    cfg = json.loads(Path(a.config).read_text()) if a.config else None
    if cfg:
        a.quick = ""
        tuning = Path(__file__).with_name("tuning.json")
        if tuning.exists():  # keep the sweep's results with the model, for the site and the model card
            t = json.loads(tuning.read_text())
            selection = {r["name"]: {"val_loss": r["val_loss"], "epochs": r["epochs"], "params": r["params"]} for r in t["results"]}
            selection["_ensemble"] = {"val_loss": t["config"]["val_loss"], "members": [m["name"] for m in t["config"]["members"]],
                                      "simple_rule": t["config"]["simple_rule_loss"]}
    if a.quick:
        q_arch, q_ep = a.quick.split(":")
        prev = json.loads((out / "report.json").read_text()) if (out / "report.json").exists() else {}
        selection = prev.get("selection", {}) or {q_arch: {"val_loss": None, "epochs": int(q_ep)}}
        selection.setdefault(q_arch, {"val_loss": None, "epochs": int(q_ep)})
    for arch in ([] if (a.quick or cfg) else a.archs.split(",")):
        t0 = time.time()
        _, hist = train(d, train_p, a.epochs, val_p, arch=arch)
        k = int(np.argmin(hist))
        selection[arch] = {"val_loss": round(float(hist[k]), 5), "epochs": k + 1, "minutes": round((time.time() - t0) / 60, 1)}
        print("==", arch, selection[arch])
    if cfg:
        arch = "+".join(m.get("name", m["arch"]) for m in cfg["members"])
        best = max(int(m["epochs"]) for m in cfg["members"])
    elif a.quick:
        arch, best = q_arch, int(q_ep)
    else:
        arch = min(selection, key=lambda x: selection[x]["val_loss"])
        best = selection[arch]["epochs"]
    print("chosen", arch, "epochs", best, json.dumps(selection))

    # 2. Held-out model: same recipe on the training windows only. Calibrated on validation, scored once on test.
    hold = fit(d, train_p, cfg["members"], "(held out)") if cfg else train(d, train_p, best, arch=arch)[0]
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
    report.update({"architecture": arch, "selection": selection, "config": cfg, "epochs": best, "trained_on": [str(d.dates[0]), str(d.dates[-1])],
                   "val_window": [val_start, test_start], "test_window": [test_start, str(d.dates[-1])], "lookback": LOOKBACK, "horizon": HORIZON, "quantiles": list(QUANTILES),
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
    all_p = d.pairs(0, T - 1 - HORIZON, a.stride)
    final = fit(d, all_p, cfg["members"], "(all history)") if cfg else train(d, all_p, best, arch=arch)[0]
    out.mkdir(parents=True, exist_ok=True)
    export_onnx(final, out / "trendlens.onnx")
    (out / "report.json").write_text(json.dumps(report, indent=1))
    (out / "calibration.json").write_text(json.dumps(cal, indent=1))
    (out / "backtest.json").write_text(json.dumps(backtest, separators=(",", ":")))
    print("wrote", out / "trendlens.onnx")


if __name__ == "__main__":
    main()
