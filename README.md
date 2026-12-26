<div align="center">

<a href="https://saad-stock-forecast.pages.dev"><img src="docs/images/banner.svg" alt="TrendLens: charts, a screener and likely 60-day ranges for thousands of US stocks" width="100%"></a>

<p>
  <a href="https://saad-stock-forecast.pages.dev"><b>Open the live app</b></a> ·
  <a href="docs/ARCHITECTURE.md">Architecture</a> ·
  <a href="docs/MODEL.md">Model card</a> ·
  <a href="docs/API.md">API</a> ·
  <a href="docs/DEVELOPMENT.md">Development</a>
</p>

<p>
  <img alt="Range held on unseen months" src="https://img.shields.io/badge/range%20held-83%20in%20100-2E5AD1?style=flat-square">
  <img alt="Companies" src="https://img.shields.io/badge/companies-3%2C600%2B-17233E?style=flat-square">
  <img alt="Prices from 2010" src="https://img.shields.io/badge/prices-2010%20to%20today-17233E?style=flat-square">
  <img alt="Networks compared" src="https://img.shields.io/badge/networks%20compared-11-17233E?style=flat-square">
  <img alt="No server needed" src="https://img.shields.io/badge/site-static%2C%20no%20keys-55627A?style=flat-square">
  <img alt="Hosted on Cloudflare Pages" src="https://img.shields.io/badge/hosted%20on-Cloudflare%20Pages-55627A?style=flat-square&logo=cloudflare&logoColor=white">
</p>

</div>

TrendLens is a free, open charting site for more than 3,600 US-listed companies: every stock that trades enough to
chart honestly, from Apple to small caps. It has candlestick charts with the usual indicators,
a stock screener, a heatmap of the whole market, a watchlist, and side-by-side comparison. On top of the chart it draws
where each price is **likely to be over the next 60 trading days**, as a shaded range rather than a single number.
Every claim about that range is tested on months the model never saw, next to a simple rule it has to beat.

> [!NOTE]
> Prices come from Yahoo Finance through OpenBB. Every company refreshes after the close; the S&P 500 also refreshes
> every 30 minutes while the US market is open, about 15 minutes delayed. TrendLens is a portfolio and learning project, not financial advice.

<br>

<p align="center">
  <img src="docs/images/hero.png" alt="TrendLens home page: the headline and Microsoft's price with its 60-day range opening like a fan" width="100%">
</p>

## Contents

- [What you can do](#what-you-can-do)
- [A tour of the app](#a-tour-of-the-app)
- [How the forecast works](#how-the-forecast-works)
- [How often it is right](#how-often-it-is-right)
- [Choosing the model](#choosing-the-model)
- [Fresh data, every half hour](#fresh-data-every-half-hour)
- [Architecture](#architecture)
- [Tech stack](#tech-stack)
- [Run it locally](#run-it-locally)
- [Project structure](#project-structure)
- [Documentation](#documentation)
- [Credits](#credits)

## What you can do

| | |
|---|---|
| **Read a chart** | Minute candles for the last day and the last five days (1, 5, 15, 30 or 60 minutes each), and daily candles for one month to two years. Volume, volume by price, and indicators you can switch on and off: SMA 20/50/200, EMA 12/26, Bollinger Bands, RSI and MACD in their own panes. |
| **Draw on it** | Trend lines, price levels, boxes, Fibonacci levels and a ruler that reads out the change between two points. Drawings stay on their candles when you change the range, and are saved in your browser for each company. Heikin Ashi candles too. |
| **See a likely range** | A low, a middle and a high for each of the next 60 trading days, built to hold the real price 8 times in 10. A slider reads it out in plain words. |
| **Look back** | See the forecast a held-out copy of the model made months ago, with what the price really did drawn inside it. |
| **Find levels and gaps** | Prices where the stock turned around at least twice, and prices it jumped across and has not traded back through. Found from the candles on screen, so they follow the range you pick. |
| **Test a rule** | Four simple buy-and-sell rules on past daily prices, with costs, next to just owning the stock. Every trade is marked on the chart. |
| **Practise with pretend money** | A $100,000 practice account at the site's real prices, with a journal of every trade. Saved in your browser; no real orders. |
| **Set a price alert** | A note on the page when a price is reached. Checked while TrendLens is open. |
| **Watch a live order book** | Gold, silver, Bitcoin, Ethereum and Solana: where orders are waiting, second by second, with the biggest trades and who is buying or selling in a hurry. From Binance's free public feed. |
| **Replay a day** | Hide the later candles and play the day forward one candle at a time, or drag to any moment. |
| **See the whole market at once** | A heatmap of the S&P 500 or the 1,000 biggest companies, sized by company value or money traded and coloured by the change over a day to a year, or by the model's risk. Zoom into a sector, find a company, or switch to colours that work with red-green colour blindness. |
| **Screen 3,600+ companies** | Filter by sector, price, recent change, RSI, the 200-day average, volume, distance from the 52-week high and the model's likely swing, for every company or only the S&P 500. Five ready-made screens. |
| **Scan the market** | A sector map coloured by the day's move, the biggest rises and falls, and the calmest and most volatile stocks by the model. |
| **Keep a watchlist and compare** | Star companies (saved in your browser) and put up to four on one chart, as percentage change from the same day. |
| **Get around fast** | Ctrl+K finds any company or page. Light and dark themes, a full-screen chart, and a button that saves the chart as a picture. |

## A tour of the app

### The chart

<p align="center">
  <img src="docs/images/chart.png" alt="Nvidia's chart: one year of candles with the 50 and 200-day averages, the 60-day range opening on the right, drawing tools on the left and a panel with every company" width="100%">
</p>

Candles come from [Lightweight Charts](https://github.com/tradingview/lightweight-charts), TradingView's open-source
library. The blue fan on the right is the forecast. Below the chart: a slider that reads the range out for any day, one-week to one-year returns, the 52-week range,
volatility, RSI, average volume, the model's risk rank and the position against the 200-day average.

### Levels, rules and practice

<p align="center">
  <img src="docs/images/rules.png" alt="Nvidia in the dark theme with the 20-day breakout rule tested: its buys and sells marked on the candles, and a panel comparing the rule with just owning the stock" width="100%">
</p>

A rule decides at one day's close and trades at the next day's open, and pays 0.1% each way. It is tested on about a
year of one stock, which is far too little to prove that it works, and the panel says so. Levels and gaps describe the
past; they have not been tested as signals.

### Live order book

<p align="center">
  <img src="docs/images/live.png" alt="Live Bitcoin order book in the dark theme: bright bands where many orders wait, the price line running between them, circles for big trades and a panel with the last minute's buying and selling" width="100%">
</p>

Your browser connects straight to Binance's public feed for this page only, so Binance can see your IP address and
TrendLens stores nothing. The picture starts when you open the page and covers the nearest 1,000 prices on each side.
These are perpetual contracts on one exchange, not the whole market, and Binance is blocked in some countries. US stocks
have no live order book here: that data is not free.

### Minute candles

<p align="center">
  <img src="docs/images/minutes.png" alt="Nvidia on 24 December 2026 in one-minute candles, with volume by price along the left edge and the previous close as a dashed line" width="100%">
</p>

The bars along the left show how much was traded at each price. They are worked out from one-minute candles, so they are
close, not exact: the data does not say at which price inside a minute each share changed hands.

### The heatmap

<p align="center">
  <img src="docs/images/heatmap.png" alt="Heatmap of the S&P 500 on 24 December 2026: tiles grouped by sector, sized by company value, green for rises and red for falls" width="100%">
</p>

### Look back

<p align="center">
  <img src="docs/images/lookback.png" alt="Look-back for AMD: the forecast made on 30 September 2026 with the real price drawn in orange inside the range on 50 of 60 days" width="100%">
</p>

The forecast here was made by a copy of the model that had not seen anything after 30 September 2026. The orange line
is what the price really did.

### The screener

<p align="center">
  <img src="docs/images/screener.png" alt="The screener with the Momentum screen applied: 549 companies sorted by one-month change, with sparklines and the model's likely swing" width="100%">
</p>

### The market

<p align="center">
  <img src="docs/images/market.png" alt="Sector map for 24 December 2026, with how many stocks rose and fell, biggest rises and falls, and the calmest and most volatile stocks" width="100%">
</p>

Pick a sector to open the screener filtered to it, or a company to chart it.

### On a phone

<p align="center">
  <img src="docs/images/mobile.png" alt="TrendLens on a 390 px wide phone screen showing Apple's chart" width="320">
</p>

## How the forecast works

1. **Read the last 60 days.** For each company the model takes its daily returns and the whole market's, each divided by
   how jumpy that series usually is. A 2% day for a utility and a 6% day for a chip maker then look alike, so one model
   serves every company.
2. **Draw a range.** It outputs a low, a middle and a high for each of the next 60 trading days in one step, trained with
   quantile loss so the low and high sit at the 10th and 90th percentile.
3. **Calibrate.** On twelve months it never trained on, the width is stretched until the range holds 8 times in 10.
4. **Test once.** It is then scored on the latest six months, which no model or setting was chosen on.

The middle line is the weak part. On the test months it missed by 15.4% on average, and simply guessing "no change"
missed by 15.2%, so TrendLens cannot tell you whether a stock will rise or fall. The value is in the width: how far a
stock is likely to move.

## How often it is right

<p align="center">
  <img src="docs/images/accuracy.png" alt="Accuracy section: the range held 83 times in 100, from ±7.6% a week ahead to ±30.2% at 60 days, about the same as a simple rule" width="100%">
</p>

Tested on **249,419 forecasts across 3,648 companies** made between 24 June and 30 September 2026 and scored against what
really happened. The simple rule is "last close, plus or minus 1.28 × the stock's recent volatility", stretched on the
same months in the same way.

| Days ahead | Inside TrendLens range | Range width | Inside simple rule | Rule width |
|---|---|---|---|---|
| 1 | 84 in 100 | ±3.2% | 83 in 100 | ±3.2% |
| 5 | 85 in 100 | ±7.6% | 84 in 100 | ±7.3% |
| 20 | 84 in 100 | ±16.8% | 84 in 100 | ±15.9% |
| 30 | 83 in 100 | ±20.8% | 82 in 100 | ±19.5% |
| 60 | 82 in 100 | ±30.2% | 80 in 100 | ±28.5% |

Counting both how often the range holds and how wide it is (the interval score), TrendLens is **0.25% better** than the
simple rule: 0.5807 against 0.5821, lower is better. That is close to a tie, and it is shown as one. The range held 83
times in 100 against a target of 80. Small companies move far more than large ones, so these ranges are wider than an
S&P 500-only model would give.

## Choosing the model

Eleven networks were trained on 3.3 million examples from more than 3,600 companies, 2010 to mid-2025, on two GPUs, and
compared on the following twelve months. Five are averaged, and that average is what runs on the site.

| Network | Weights | Validation loss |
|---|---|---|
| **Average of the five marked below** | 7.98M | **0.2747** |
| Simple rule | – | 0.2754 |
| **Transformer, 6 layers, width 256** | 4.93M | 0.2791 |
| **Temporal convolution, 128 channels, 6 levels** | 409k | 0.2792 |
| **Transformer, 4 layers, width 192** | 1.54M | 0.2793 |
| Temporal convolution, wide | 1.36M | 0.2798 |
| Transformer, 3 layers, width 128 | 518k | 0.2807 |
| **LSTM, 2 layers × 96** | 185k | 0.2825 |
| GRU, 2 layers × 96 | 156k | 0.2827 |
| LSTM, 2 layers × 256 | 905k | 0.2829 |
| **Transformer, 4 layers, width 128** | 914k | 0.2835 |
| LSTM, 3.3M weights | 3.34M | 0.2854 |
| LSTM, 3 layers × 192 | 840k | 0.2875 |

Pinball loss in volatility units, lower is better; every result is in [training/tuning.json](training/tuning.json). No
single network beat the simple rule on the comparison months, not even the 4.9M-weight Transformer. Only the average of
five did. Full details are in the [model card](docs/MODEL.md).

## Fresh data, every half hour

| Job | When | What it does |
|---|---|---|
| [Prices and deploy](.github/workflows/daily.yml) | Every 30 min during US trading hours, after the close, and on every push to `main` | Downloads the last 10 days through OpenBB (the S&P 500 during the day, every company after the close), runs the tests, rebuilds the site data with the saved model and deploys it. During the day the last candle is today's price so far. |
| [Secret scan](.github/workflows/secrets.yml) | Every push and pull request | gitleaks over the full history. |

## Architecture

```mermaid
flowchart LR
  W[Nasdaq symbol directory<br/>+ S&P 500 list] --> P[pipeline/fetch.py]
  Y[Yahoo Finance<br/>via OpenBB] --> P
  P --> D[(prices.parquet<br/>2010 to today)]
  D --> T[training<br/>tune.py + train.py]
  T --> M[(trendlens.onnx<br/>5-network ensemble)]
  D --> API[FastAPI + onnxruntime]
  M --> API
  API --> E[export_static.py]
  E --> J[(site JSON)]
  J --> WEB[React + Lightweight Charts<br/>on Cloudflare Pages]
```

Training and serving import the same `features.py`, so the inputs can never drift apart. The site is fully static: every
forecast is computed by the scheduled job and shipped as JSON, so there is no server, no API key in the browser and
nothing to leak. [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) explains each decision.

## Tech stack

| Area | Tools |
|---|---|
| Data | OpenBB (yfinance provider), pandas, PyArrow; Nasdaq for the company list |
| Model | PyTorch Transformer, temporal convolution and LSTM ensemble, quantile loss, ONNX export |
| Backend | FastAPI, Pydantic v2, onnxruntime, pytest |
| Frontend | React 18, TypeScript, Vite, Lightweight Charts 5 |
| Automation | GitHub Actions (prices every 30 minutes, tests, deploy, gitleaks) |
| Hosting | Cloudflare Pages with a strict Content Security Policy |

## Run it locally

**Site** (http://localhost:3004):

```bash
cd frontend
npm ci
npm run dev
```

**Fresh prices and site data:**

```bash
cd backend
pip install -r requirements-dev.txt -r pipeline/requirements.txt
python -m pipeline.fetch --out data                                          # the S&P 500, a few minutes
python -m pipeline.fetch --out data --universe all --start 2023-06-01        # or every US-listed company
python scripts/export_static.py ../frontend/public/data
```

**API** (http://127.0.0.1:8004/docs):

```bash
cd backend
python run.py
pytest -q
```

**Tests for the chart tools:** `npm test` in `frontend`.

Tuning, retraining and deploying are covered in [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md).

## Project structure

```text
TrendLens/
├── .github/workflows/       prices and deploy, secret scan
├── backend/
│   ├── app/
│   │   ├── features.py      data preparation shared with training
│   │   ├── indicators.py    SMA, EMA, RSI, MACD, Bollinger Bands, screener stats
│   │   ├── forecaster.py    loads the model and prices, ranges, screener rows, sector overview
│   │   ├── router.py        /predict /backtest /report /screener /indicators /compare /overview
│   │   └── schemas.py       response models
│   ├── pipeline/fetch.py    company list and prices through OpenBB
│   ├── models/              trendlens.onnx, calibration, report, look-back, model_config
│   ├── scripts/             export_static.py writes the site data
│   └── tests/               pytest suite
├── training/
│   ├── tune.py              network sweep and greedy ensemble search
│   ├── train.py             split, train, calibrate, test, export
│   └── tuning.json          every sweep result
├── frontend/src/            Market, Workspace (chart), Dock (side panel), Screener, ProChart, Accuracy
└── docs/                    architecture, model card, API, development
```

## Documentation

| Document | What is inside |
|---|---|
| [Architecture](docs/ARCHITECTURE.md) | Data flow, schedules, time split, design decisions, security |
| [Model card](docs/MODEL.md) | Data, inputs, networks, sweep, calibration, full results, limits |
| [API](docs/API.md) | Every endpoint with examples |
| [Development](docs/DEVELOPMENT.md) | Setup, fetching prices, tuning, retraining, deploying, secrets |

## Credits

- **Prices:** Yahoo Finance, fetched with [OpenBB](https://github.com/OpenBB-finance/OpenBB). Yahoo's data is for
  personal and learning use.
- **Company list:** Nasdaq's symbol directory; S&P 500 members from Wikipedia, "List of S&P 500 companies".
- **Charts:** [Lightweight Charts](https://github.com/tradingview/lightweight-charts) by TradingView, Apache 2.0.
- **Built by** [Saad Momin](https://github.com/SAAD-MOMIN-37).

## Licence

The code is released under the [MIT licence](LICENSE). Prices belong to Yahoo Finance and are downloaded for personal
and learning use, so no price data is kept in this repository.
