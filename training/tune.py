"""Hyperparameter sweep and ensemble search for TrendLens.

    python tune.py --prices ../backend/data/prices.parquet --out ../backend/models

Every configuration is trained on the same training windows and scored by pinball loss on the validation months
(the 12 months before the last 6). The test months are never touched here. Then a greedy ensemble search adds models
one at a time while the average of their forecasts lowers the validation loss.

Writes:
    training/tuning.json            every configuration's result and the ensemble path
    <out>/model_config.json         the winning model (one config or an ensemble), read by train.py --config
"""

from __future__ import annotations

import argparse
import json
import time
from pathlib import Path

import numpy as np
import torch

from train import DEV, Data, build, pinball, run, train  # noqa: F401

SWEEP: list[dict] = [
    {"name": "gru-small", "arch": "gru", "hidden": 96, "layers": 2},
    {"name": "gru-large", "arch": "gru", "hidden": 192, "layers": 3},
    {"name": "gru-large-slow", "arch": "gru", "hidden": 192, "layers": 3, "dropout": 0.2, "lr": 1e-3},
    {"name": "lstm-small", "arch": "lstm", "hidden": 96, "layers": 2},
    {"name": "lstm-large", "arch": "lstm", "hidden": 192, "layers": 3},
    {"name": "lstm-large-slow", "arch": "lstm", "hidden": 192, "layers": 3, "lr": 1e-3, "max_epochs": 2},
    {"name": "lstm-wide", "arch": "lstm", "hidden": 256, "layers": 2, "dropout": 0.2},
    {"name": "tcn-small", "arch": "tcn", "ch": 64, "levels": 5},
    {"name": "tcn-large", "arch": "tcn", "ch": 128, "levels": 6},
    {"name": "transformer-small", "arch": "transformer", "d": 64, "layers": 2, "heads": 4, "ff": 128},
    {"name": "transformer-small-slow", "arch": "transformer", "d": 64, "layers": 2, "heads": 4, "ff": 128, "lr": 1e-3},
    {"name": "transformer-medium", "arch": "transformer", "d": 128, "layers": 3, "heads": 8, "ff": 256},
    {"name": "transformer-large", "arch": "transformer", "d": 128, "layers": 4, "heads": 8, "ff": 512, "dropout": 0.2},
    {"name": "transformer-xl-slow", "arch": "transformer", "d": 192, "layers": 4, "heads": 8, "ff": 512, "lr": 1e-3, "dropout": 0.2},
    # Bigger networks, worth trying once the data covers every US stock rather than 500. Three-layer RNNs train 10 to 30
    # times slower than two-layer ones here, so the big LSTM goes wide rather than deep, and deep ones stop at 2 epochs.
    {"name": "lstm-xl", "arch": "lstm", "hidden": 512, "layers": 2, "dropout": 0.2, "lr": 1e-3},
    {"name": "transformer-xxl", "arch": "transformer", "d": 256, "layers": 6, "heads": 8, "ff": 1024, "lr": 5e-4, "dropout": 0.2},
    {"name": "tcn-xl", "arch": "tcn", "ch": 256, "levels": 6, "dropout": 0.2, "lr": 1e-3},
]


def loss(q: np.ndarray, y: np.ndarray) -> float:
    return float(pinball(torch.from_numpy(q), torch.from_numpy(y)))


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--prices", default="../backend/data/prices.parquet")
    ap.add_argument("--out", default="../backend/models")
    ap.add_argument("--epochs", type=int, default=4, help="most epochs per configuration (early stopping usually ends sooner)")
    ap.add_argument("--stride", type=int, default=3, help="every n-th day as a training origin, to keep the sweep fast")
    ap.add_argument("--val-months", type=int, default=12)
    ap.add_argument("--test-months", type=int, default=6)
    ap.add_argument("--max-members", type=int, default=5)
    ap.add_argument("--names", default="", help="comma-separated subset of the sweep to run (default: all)")
    ap.add_argument("--val-stride", type=int, default=1, help="every n-th day as a validation origin, to save memory")
    ap.add_argument("--save-preds", default="", help="folder: save each configuration's validation forecasts and result there")
    ap.add_argument("--no-ensemble", action="store_true", help="only train and save (one GPU's share of a split sweep)")
    ap.add_argument("--ensemble-from", default="", help="folder of saved forecasts: skip training and only search the ensemble")
    a = ap.parse_args()

    d = Data(Path(a.prices))
    end = np.datetime64(d.dates[-1])
    test_start = str(end - np.timedelta64(round(a.test_months * 30.44), "D"))
    val_start = str(np.datetime64(test_start) - np.timedelta64(round(a.val_months * 30.44), "D"))
    train_p = d.pairs(0, d.day(val_start) - 1 - 60, a.stride)
    val_p = d.pairs(d.day(val_start), d.day(test_start) - 1 - 60, a.val_stride)
    _, _, _, y_val = d.batch(val_p)
    print(f"train {len(train_p):,} val {len(val_p):,}; validation {val_start} to {test_start}", flush=True)

    # The plain "no change, plus or minus 1.28 x volatility" rule, in the same units, as a floor to beat.
    rule = np.zeros((len(val_p), 3, 60), np.float32)
    rule[:, 0], rule[:, 2] = -1.2816, 1.2816
    results, preds = [], {}
    print("simple rule val loss", round(loss(rule, y_val), 5), flush=True)

    sweep = [x for x in SWEEP if not a.names or x["name"] in a.names.split(",")]
    if a.ensemble_from:  # results from parallel runs, one per GPU
        src = Path(a.ensemble_from)
        for f in sorted(src.glob("*.json")):
            r = json.loads(f.read_text())
            results.append(r)
            preds[r["name"]] = np.load(src / f"{r['name']}.npy").astype(np.float32)
            print("loaded", r["name"], r["val_loss"], flush=True)
        sweep = []
    for spec in sweep:
        t0 = time.time()
        print("==", spec["name"], flush=True)
        model, hist = train(d, train_p, min(a.epochs, spec.get("max_epochs", a.epochs)), val_p, spec=spec, patience=1)
        q = run(model, d, val_p)
        r = {"name": spec["name"], "spec": spec, "val_loss": round(loss(q, y_val), 5), "epochs": int(np.argmin(hist)) + 1,
             "history": [round(h, 5) for h in hist], "params": int(sum(p.numel() for p in model.parameters())),
             "minutes": round((time.time() - t0) / 60, 1)}
        results.append(r)
        preds[spec["name"]] = q
        print("  ->", {k: r[k] for k in ("val_loss", "epochs", "params", "minutes")}, flush=True)
        if a.save_preds:
            Path(a.save_preds).mkdir(parents=True, exist_ok=True)
            np.save(Path(a.save_preds) / f"{spec['name']}.npy", q.astype(np.float16))
            Path(a.save_preds, f"{spec['name']}.json").write_text(json.dumps(r))
        del model
        torch.cuda.empty_cache()

    if a.no_ensemble:
        return

    # Greedy ensemble: start from the best single model, add whichever model lowers the averaged loss most.
    ranked = sorted(results, key=lambda r: r["val_loss"])
    chosen = [ranked[0]["name"]]
    best = ranked[0]["val_loss"]
    path = [{"members": list(chosen), "val_loss": best}]
    while len(chosen) < a.max_members:
        trials = {n: loss(np.mean([preds[m] for m in chosen + [n]], axis=0), y_val) for n in preds if n not in chosen}
        n, v = min(trials.items(), key=lambda kv: kv[1])
        if v >= best - 1e-4:   # stop when the gain is negligible
            break
        chosen.append(n)
        best = round(v, 5)
        path.append({"members": list(chosen), "val_loss": best})
        print("ensemble", chosen, best, flush=True)

    by = {r["name"]: r for r in results}
    config = {
        "members": [{**by[n]["spec"], "epochs": by[n]["epochs"]} for n in chosen],
        "val_loss": best, "single_best": ranked[0]["name"], "single_best_loss": ranked[0]["val_loss"],
        "simple_rule_loss": round(loss(rule, y_val), 5), "val_window": [val_start, test_start],
    }
    Path(__file__).with_name("tuning.json").write_text(json.dumps({"results": ranked, "ensemble_path": path, "config": config}, indent=1))
    Path(a.out, "model_config.json").write_text(json.dumps(config, indent=1))
    print(json.dumps(config, indent=1))


if __name__ == "__main__":
    main()
