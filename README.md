<div align="center">

<a href="https://saad-stock-forecast.pages.dev"><img src="docs/images/banner.svg" alt="TrendLens: likely 60-day price ranges for S&P 500 stocks" width="100%"></a>

<p>
  <a href="https://saad-stock-forecast.pages.dev"><b>Open the live app</b></a> ·
  <a href="docs/ARCHITECTURE.md">Architecture</a> ·
  <a href="docs/MODEL.md">Model card</a> ·
  <a href="docs/API.md">API</a> ·
  <a href="docs/DEVELOPMENT.md">Development</a>
</p>

<p>
  <img alt="Range holds on unseen months" src="https://img.shields.io/badge/range%20held-83%20in%20100-2E5AD1?style=flat-square">
  <img alt="Companies" src="https://img.shields.io/badge/companies-501-17233E?style=flat-square">
  <img alt="Model size" src="https://img.shields.io/badge/model-630%20KB%20ONNX-17233E?style=flat-square">
  <img alt="No server needed" src="https://img.shields.io/badge/site-static%2C%20no%20keys-55627A?style=flat-square">
  <img alt="Hosted on Cloudflare Pages" src="https://img.shields.io/badge/hosted%20on-Cloudflare%20Pages-55627A?style=flat-square&logo=cloudflare&logoColor=white">
</p>

</div>

TrendLens shows where a stock's price is **likely to be over the next 60 trading days**, as a shaded range rather than a
single number, for each of 501 S&P 500 companies. Every claim on the page is backed by a test on months the model never
saw, next to a simple rule it has to beat.

> [!NOTE]
> The data ends on 30 December 2016, so the forecasts are for early 2017. TrendLens is a portfolio and learning
> project, not financial advice.

<br>

<p align="center">
  <img src="docs/images/hero.png" alt="TrendLens home page: the headline and Microsoft's price with its 60-day range opening like a fan" width="100%">
</p>

## Contents

- [What you can do](#what-you-can-do)
- [A tour of the app](#a-tour-of-the-app)
- [How it works](#how-it-works)
- [How often it is right](#how-often-it-is-right)
- [What changed from the first version](#what-changed-from-the-first-version)
- [Architecture](#architecture)
- [Tech stack](#tech-stack)
- [Run it locally](#run-it-locally)
- [Project structure](#project-structure)
- [Documentation](#documentation)
- [Credits](#credits)

## What you can do

<table>
<tr>
<td width="50%" valign="top">

### See a likely range
Pick any of 501 companies and slide from 1 to 60 trading days ahead. The page tells you, in one sentence, where the
price will most likely be and how big the swing is.

</td>
<td width="50%" valign="top">

### Check it on the past
Switch to the look-back view: a copy of the model that had seen nothing after 5 October 2016 made a forecast, and the
real price is drawn over it so you can see whether the range held.

</td>
</tr>
<tr>
<td valign="top">

### Compare companies at a glance
The company list shows each stock's likely 30-day swing, so calm utilities and jumpy chip makers stand out
before you click.

</td>
<td valign="top">

### Read the track record
The accuracy section says how often the range held, how wide it is, and how it compares with a simple rule, in plain
numbers.

</td>
</tr>
</table>

## A tour of the app

### The forecast

<p align="center">
  <img src="docs/images/forecast.png" alt="Apple's forecast: closing prices in ink, the likely range shaded in blue, a horizon slider and a plain-language reading" width="100%">
</p>

History is drawn in ink and the likely range in a blue wash, on engineering paper. Point at any day for its price, or
at any future day for its range. The slider changes the horizon and the sentence above the chart updates with it.

### Check it on the past

<p align="center">
  <img src="docs/images/lookback.png" alt="Look-back view for Apple: the forecast made on 5 October 2016 with the real price drawn in orange inside the range" width="100%">
</p>

The orange line is what really happened after the forecast date. For Apple the price stayed inside the range on all
60 trading days. Other companies do worse, and the page shows them just the same.

### How often it is right

<p align="center">
  <img src="docs/images/accuracy.png" alt="Accuracy section: 8 in 10 inside the range, range width from 4.1% to 13.7%, a little better than a simple rule, and a table by horizon" width="100%">
</p>

### How it works

<p align="center">
  <img src="docs/images/method.png" alt="How it works: three steps, reading the last 60 days, drawing a range, and testing on months it never saw" width="100%">
</p>

### On a phone

<p align="center">
  <img src="docs/images/mobile.png" alt="TrendLens on a 390 px wide phone screen" width="320">
</p>

## How it works

```mermaid
flowchart LR
    A[Daily closes<br>2010 to 2016] --> B[Undo stock splits]
    B --> C[Daily % moves<br>stock and market]
    C --> D[Divide by recent<br>volatility]
    D --> E[GRU network]
    E --> F[Low, middle, high<br>for days 1 to 60]
    F --> G[Calibrate on<br>validation months]
    G --> H[Price range<br>on the site]
```

1. **Clean the prices.** 100 stock splits are found and undone, so Apple's 7-for-1 split in 2014 no longer looks like a crash.
2. **Read the last 60 days.** The input is each day's move for the stock and for the market average, divided by how
   jumpy the stock has been lately. One model can then serve all 501 companies.
3. **Predict a range.** A two-layer GRU outputs the 10th, 50th and 90th percentile of the move for every day from 1 to
   60 at once, trained with quantile (pinball) loss.
4. **Calibrate.** On validation months only, the range is stretched until it holds about 8 times in 10, and the middle
   line is pulled towards "no change" as far as that helps. It helped all the way, so the middle line is the last close.
5. **Test once.** Only then are the July to December 2016 forecasts scored. After that the same recipe is retrained on
   all the data for the live forecasts.

## How often it is right

Measured on **33,506 forecasts across 501 companies**, made from 1 July to 5 October 2016 and each checked over the next
60 trading days. None of those months were used for training or tuning.

| Days ahead | Inside TrendLens range | Width (middle company) | Inside simple rule | Rule width |
|---|---|---|---|---|
| 1 | 86 in 100 | ±1.8% | 86 in 100 | ±1.8% |
| 5 | 86 in 100 | ±4.1% | 85 in 100 | ±3.9% |
| 20 | 86 in 100 | ±7.7% | 86 in 100 | ±7.8% |
| 30 | 84 in 100 | ±9.3% | 83 in 100 | ±9.4% |
| 60 | 79 in 100 | ±13.7% | 76 in 100 | ±12.8% |
| **All** | **83 in 100** | | **82 in 100** | |

The **simple rule** is the honest baseline: today's price plus or minus 1.28 times recent volatility times the square
root of the days ahead, stretched on the same validation months. On the interval score (width plus a penalty for each
miss, lower is better) TrendLens scores **0.266** against the rule's **0.274**, a small but real edge, largest at
longer horizons.

**What it cannot do:** call the direction. Before calibration the network's middle line missed by 6.6% on average
against 5.7% for guessing "no change", so calibration set the middle line to the last close. This is the expected result
for daily stock prices, and the site says so instead of showing a confident arrow.

Full details, including the training curve and limits, are in [docs/MODEL.md](docs/MODEL.md).

## What changed from the first version

| First version (GRU + LSTM) | TrendLens |
|---|---|
| Predicted the next price from the last 10 scaled prices, fed back 60 times | Predicts all 60 days at once from 60 days of returns |
| One 0-to-1 scaler per company, fitted on 2010-2016 prices | Volatility-scaled returns, the same for every company and year |
| Stock splits left in, so split stocks showed fake crashes | 100 splits detected and undone |
| One number per day, no measure of doubt | Low, middle and high for every day, calibrated to hold 8 in 10 |
| No test on unseen data; some forecasts showed +128% in a month | Time-split test against "no change" and a simple rule; test fails if any 60-day middle moves more than 25% |
| TensorFlow in the API (about 500 MB) | onnxruntime (about 15 MB), model is 630 KB |

## Architecture

```mermaid
flowchart TB
    subgraph Browser["Browser (Cloudflare Pages, static)"]
        UI[React 18 + Vite] --> J[(data/*.json<br>501 companies,<br>report, look-back)]
    end
    subgraph Optional["Optional Python API"]
        API[FastAPI] --> ORT[onnxruntime]
        ORT --> M[(trendlens.onnx)]
        API --> F[features.py]
    end
    subgraph Training["Offline training"]
        P[(prices.csv)] --> F2[features.py] --> T[PyTorch GRU] --> M
        T --> R[(report.json<br>backtest.json<br>calibration.json)]
    end
    API -- export_static.py --> J
```

Training and serving import the same `features.py`, so the inputs can never drift apart. The production site is fully
static: every forecast is computed once and shipped as JSON, so there is no server, no API key and nothing to leak.
[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) explains each decision.

## Tech stack

| Area | Tools |
|---|---|
| Model | PyTorch GRU, quantile loss, ONNX export |
| Data | pandas, NumPy; NYSE daily prices 2010-2016 |
| Backend | FastAPI, Pydantic v2, onnxruntime, pytest |
| Frontend | React 18, TypeScript, Vite, Archivo variable font, hand-drawn SVG charts |
| Hosting | Cloudflare Pages with a strict Content Security Policy |

## Run it locally

**Site** (http://localhost:3004, works without the API):

```bash
cd frontend
npm ci
npm run dev
```

**API** (http://127.0.0.1:8004/docs):

```bash
cd backend
python -m venv .venv
.venv/Scripts/activate        # macOS/Linux: source .venv/bin/activate
pip install -r requirements-dev.txt
python run.py
pytest -q
```

Retraining and deploying are covered in [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md).

## Project structure

```text
TrendLens/
├── backend/
│   ├── app/
│   │   ├── features.py      data preparation shared with training
│   │   ├── forecaster.py    loads the model and prices, answers from memory
│   │   ├── router.py        /predict, /backtest, /report, /search, /companies
│   │   └── schemas.py       response models
│   ├── models/              trendlens.onnx, calibration, report, look-back, prices
│   ├── scripts/             export_static.py writes the site data
│   └── tests/               pytest suite
├── training/train.py        split, train, calibrate, test, export
├── frontend/
│   ├── public/data/         one JSON per company, index and report
│   └── src/                 App, Chart, HeroFan, CompanyList, Accuracy
└── docs/                    architecture, model card, API, development
```

## Documentation

| Document | What is inside |
|---|---|
| [Architecture](docs/ARCHITECTURE.md) | Data flow, time split, design decisions, security |
| [Model card](docs/MODEL.md) | Data, inputs, network, training, calibration, full results, limits |
| [API](docs/API.md) | Every endpoint with examples |
| [Development](docs/DEVELOPMENT.md) | Setup, retraining, exporting, deploying |

## Credits

- **Data:** "New York Stock Exchange: S&P 500 companies historical prices with fundamental data", published on
  Kaggle by Dominik Gawlik (prices and securities files).
- **Built by** [Saad Momin](https://github.com/SAAD-MOMIN-37).
