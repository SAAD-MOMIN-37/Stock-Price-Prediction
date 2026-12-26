# Architecture

TrendLens is a static website rebuilt on a schedule. Training and serving share one file of data preparation code
(`backend/app/features.py`), so the model always sees inputs prepared the same way.

```mermaid
flowchart LR
  subgraph sources [Sources]
    W[Nasdaq symbol directory<br/>+ S&P 500 list]
    Y[Yahoo Finance<br/>via OpenBB]
  end
  W --> P[pipeline/fetch.py]
  Y --> P
  P --> D[(backend/data<br/>prices.parquet, 2010 to today)]
  D --> T[training/train.py<br/>GRU, LSTM, TCN, Transformer<br/>compared on validation]
  T --> M[(trendlens.onnx<br/>calibration, report, backtest)]
  D --> API[FastAPI + onnxruntime]
  M --> API
  API --> EXP[export_static.py]
  EXP --> J[(site JSON)]
  J --> WEB[React + Lightweight Charts<br/>Cloudflare Pages]
```

## Schedules

| Workflow | When | What it does |
|---|---|---|
| `daily.yml` (Prices and deploy) | Every 30 minutes, 9:30 to 16:15 New York, and 22:30 UTC on weekdays; on every push to `main` | Downloads the last 10 days of prices (the S&P 500 in trading hours, every company otherwise) and merges them into the cached history, downloads the last week of one-minute prices, runs the tests, rebuilds the site data with the saved model and deploys. During trading hours the last candle is today's price so far. |
| `secrets.yml` | Every push and pull request | gitleaks over the full history. |

"Real time" here means about 15 minutes delayed, refreshed every half hour: Yahoo's daily bar for today while the
market is open. The model works on daily bars, so a new forecast during the day uses today's price so far as the last
close.

## Which companies are covered

`pipeline/fetch.py --universe all` reads Nasdaq's official symbol directory: about 5,500 ordinary shares and ADRs on
NASDAQ, NYSE, NYSE American and NYSE Arca. Funds, warrants, rights, units, preferred shares and notes are left out.
Sectors and company values come from Yahoo's stock screener, 250 companies per request.

The site and the model keep the stocks whose last 250 sessions have a median price of at least $1 and a median traded
value of at least $1 million a day, about 3,700 of them. Below that a handful of trades can move the price, and a range
says little. S&P 500 members always stay, and their average return is "the market" the model reads.

When Yahoo rewrites a stock's history after a split, the saved prices no longer match the fresh ones; that stock's full
history is then downloaded again.

## Why it is built this way

| Decision | Reason |
|---|---|
| Predict a **range**, not one price | Daily stock moves are close to random. A range that holds about 8 times in 10 is honest and useful; a single number is not. |
| Predict **returns**, not prices | Returns look alike for every company and every year, so one model serves all of them and a price it has never seen cannot break it. |
| Divide moves by the stock's own **volatility** | A 2% day is huge for a utility and quiet for a chip maker. |
| Add the **market average** as a second input | Most stocks move with the market. |
| **Compare** four architectures | GRU, LSTM, a dilated temporal convolution and a small Transformer are trained on the same windows. The average with the lowest validation loss wins; the test months are not used to choose. |
| **Calibrate** on 12 months | A second step stretches the range so it holds 8 times in 10 on the validation months. Six months proved too short: a volatile half-year made the ranges too wide afterwards. |
| **ONNX** for serving | The API and the daily job need only onnxruntime, not PyTorch. |
| **Static** site | Every forecast is computed by the scheduled job and shipped as JSON. No server, no keys in the browser, nothing to leak. |

## Time split (counted back from the last day in the data)

```mermaid
gantt
  dateFormat YYYY-MM-DD
  axisFormat %Y
  section Data
  Training (windows that end before validation) :2010-01-04, 2025-06-24
  Validation, picks the model and the calibration :2025-06-24, 2026-06-24
  Test, scored once                                :2026-06-24, 2026-12-24
```

A forecast belongs to a period only if its whole 60-day window sits inside it, so no future price leaks into training.
After the test score is recorded the same recipe is trained on every complete window; that live model makes the
forecasts on the site. "Check it on the past" uses the held-out copy, which never saw anything after its forecast date.

## Files

| Path | What it does |
|---|---|
| `backend/pipeline/fetch.py` | Company list and daily prices; merges recent days; records whether today's bar is still trading. |
| `backend/pipeline/intraday.py` | One-minute prices for the last five trading days, for the 1D and 5D charts. The model does not use them. If the download fails, the site updates with the previous minutes. |
| `backend/app/features.py` | Returns, market average, model inputs, calibration and decoding to prices. Used by training and serving. |
| `backend/app/indicators.py` | SMA, EMA, RSI, MACD, Bollinger Bands and the screener statistics. Mirrored in `frontend/src/lib/indicators.ts`. |
| `training/train.py` | Builds the split, compares architectures, trains, calibrates, scores, exports ONNX and the JSON reports. `--quick` skips the comparison. |
| `backend/app/forecaster.py` | Loads the model and prices once; screener rows, ranges and the sector overview. |
| `backend/app/router.py` | `/predict`, `/backtest`, `/report`, `/screener`, `/indicators`, `/compare`, `/overview`, `/search`, `/companies`. |
| `backend/scripts/export_static.py` | Writes `index.json` (screener), `c/<TICKER>.json` (two years of candles and the range), `i/<TICKER>.json` (one-minute bars for the last day, five-minute bars for five days), `overview.json`, `report.json`, `meta.json`. |
| `frontend/src` | Markets page, chart workspace, heatmap, screener, accuracy and method sections. |
| `frontend/src/lib/levels.ts`, `rules.ts`, `practice.ts`, `alerts.ts` | Levels and gaps, the rule test, the practice account and price alerts. They run in the browser on the same files as the chart. Tested by `frontend/tests/lib.test.ts`. |
| `frontend/src/lib/book.ts`, `live.ts` | The live order book: a full copy from Binance, then its changes in order, with a new copy after any missed change and every minute. One column a second is kept for 30 minutes, in memory only. |
| `frontend/src/lib/theme.ts` | The light and dark themes, including the chart's colours. |

## Security

The site is static. Only the Live page calls an outside service: Binance's public market feed, straight from the
visitor's browser and without a key. `frontend/public/_headers` sets a strict Content Security Policy (`default-src 'self'`,
with Binance's two feed addresses as the only other places the page may connect to), `frame-ancestors 'none'` and `nosniff`. The watchlist, drawings, practice account, alerts and chart settings stay in the browser's
local storage. The API allows only `GET`. The Cloudflare token lives only in GitHub Actions secrets, and gitleaks runs
before every commit and push.
