# Architecture

TrendLens has three parts that share one file of data preparation code, so training and serving can never drift apart.

```mermaid
flowchart LR
  CSV[(prices.csv<br/>501 companies, 2010-2016)] --> F[features.py<br/>split fix, log returns, market average]
  F --> T[training/train.py<br/>PyTorch GRU]
  T --> M[(trendlens.onnx<br/>calibration.json<br/>report.json<br/>backtest.json)]
  M --> API[FastAPI + onnxruntime<br/>backend/app]
  F --> API
  API --> EXP[export_static.py]
  EXP --> J[(frontend/public/data/*.json)]
  J --> WEB[React site on Cloudflare Pages]
```

## Why it is built this way

| Decision | Reason |
|---|---|
| Predict a **range**, not one price | Daily stock moves are close to random. A single number pretends to know more than anyone can. A range that holds 8 times in 10 is honest and useful. |
| Predict **returns**, not prices | The old model scaled each company's prices to 0 to 1 from 2010-2016. Any price outside that window broke it, and it forecast +128% in a month for some stocks. Returns look alike for every company and every year. |
| Divide moves by the stock's own **volatility** | A 2% day is huge for a utility and quiet for a chip maker. Dividing by recent volatility lets one model serve all 501 companies. |
| Add the **market average** as a second input | Most stocks move with the market. The model sees both. |
| **Direct** 60-day output | The old model fed each guess back in to reach the next day, so errors piled up. This one outputs all 60 days at once. |
| **Calibration** on held-out months | After training, a second step on validation months stretches the range until it holds about 8 times in 10, and pulls the middle line towards "no change" if that helps. Both are fixed before the test months are touched. |
| **ONNX** for serving | The API needs only onnxruntime (about 15 MB), not TensorFlow or PyTorch. |
| **Static** website | The data ends on 30 December 2016, so every forecast can be computed once and shipped as JSON. No server, no keys, nothing to leak. |

## Time split

```mermaid
gantt
  dateFormat YYYY-MM-DD
  axisFormat %Y
  section Data
  Training (forecasts that end by Dec 2015) :2010-01-04, 2015-12-31
  Validation, picks epochs and calibration  :2016-01-01, 2016-06-30
  Test, scored once                          :2016-07-01, 2016-12-30
```

A forecast belongs to a period only if its whole 60-day window sits inside it, so no future price leaks into training.

After the test score is recorded, the same recipe is retrained on every window up to 30 December 2016. That final model makes the forecasts on the site. The "Check it on the past" view uses the held-out model, which never saw anything after its forecast date.

## Files

| Path | What it does |
|---|---|
| `backend/app/features.py` | Split adjustment, log returns, market average, model inputs, calibration and decoding to prices. Used by training and serving. |
| `training/train.py` | Builds the split, trains, calibrates, scores, exports ONNX and the JSON reports. |
| `backend/app/forecaster.py` | Loads the model and prices once, answers forecasts from memory with a small cache. |
| `backend/app/router.py` | `/api/stock/predict`, `/backtest`, `/report`, `/search`, `/companies`. |
| `backend/scripts/export_static.py` | Writes one JSON file per company plus `index.json` and `report.json` for the site. |
| `frontend/src` | React site: company list, chart, look-back view, accuracy and method sections. |

## Security

The site is static and calls no APIs. `frontend/public/_headers` sets a strict Content Security Policy (`default-src 'self'`), `frame-ancestors 'none'`, and `nosniff`. The API allows only `GET` and reads CORS origins from `ALLOWED_ORIGINS`.
