# API

The FastAPI service answers from memory: the model and all prices load once at start-up. It reads the daily prices in
`backend/data` (written by `python -m pipeline.fetch`); without them it falls back to the bundled 2010-2016 snapshot in
`backend/models`, which is also what the tests use. Interactive docs are at
`/docs` when it runs (`python run.py`, port 8004). Only `GET` is allowed. Examples below are real responses.

| Endpoint | Returns |
|---|---|
| `GET /health` | Whether the model loaded, and how many companies |
| `GET /api/stock/companies` | Every company with its last close |
| `GET /api/stock/search?q=&limit=` | Companies whose ticker starts with, or name contains, `q` |
| `GET /api/stock/predict?symbol=&days=&history=` | The range for the next `days` (1 to 60) trading days, plus `history` (1 to 500) past closes |
| `GET /api/stock/backtest?symbol=` | The held-out model's forecast from 5 October 2016 next to what happened |
| `GET /api/stock/report` | Test results by horizon, against "no change" and the simple rule |
| `GET /api/stock/screener?…` | Filter and sort every company (see below) |
| `GET /api/stock/indicators?symbol=&days=` | Daily candles with SMA 20/50/200, EMA 12/26, RSI 14, MACD 12/26/9 and Bollinger Bands 20/2 |
| `GET /api/stock/compare?symbols=&days=` | Percent change of 2 to 4 companies from the same starting day |
| `GET /api/stock/overview` | Advancers, decliners and a summary per sector |

Prices are adjusted for stock splits. An unknown ticker returns `404` with a hint to use `/search`; out-of-range
parameters return `422`.

## `GET /api/stock/predict?symbol=MSFT&days=3&history=3`

```json
{
  "symbol": "MSFT",
  "name": "Microsoft Corp.",
  "sector": "Information Technology",
  "last_close": 62.14,
  "last_date": "2016-12-30",
  "days": 3,
  "predicted_close": 62.14,
  "low": 60.45,
  "high": 63.94,
  "change": 0.0,
  "change_pct": 0.0,
  "history_dates": ["2016-12-28", "2016-12-29", "2016-12-30"],
  "history": [62.99, 62.9, 62.14],
  "forecast": [62.14, 62.14, 62.14],
  "forecast_low": [61.12, 60.79, 60.45],
  "forecast_high": [63.23, 63.64, 63.94]
}
```

`forecast` is the middle line. Testing showed no middle line beat "no change", so it equals the last close; the
information is in `forecast_low` and `forecast_high`, which hold the real price about 8 times in 10. Shorter horizons
are exact prefixes of longer ones.

## `GET /api/stock/backtest?symbol=MSFT` (arrays shortened)

```json
{
  "symbol": "MSFT",
  "origin": "2016-10-05",
  "dates": ["2016-10-06", "2016-10-07", "2016-10-10", "..."],
  "last_close": 57.64,
  "low": [56.96, 56.74, 56.53, "..."],
  "mid": [57.64, 57.64, 57.64, "..."],
  "high": [58.36, 58.65, 58.84, "..."],
  "actual": [57.74, 57.8, 58.04, "..."],
  "inside_range": 0.967
}
```

## `GET /api/stock/search?q=micro&limit=2`

```json
[
  {"symbol": "MCHP", "name": "Microchip Technology", "sector": "Information Technology", "last_close": 64.15, "last_date": "2016-12-30"},
  {"symbol": "MSFT", "name": "Microsoft Corp.", "sector": "Information Technology", "last_close": 62.14, "last_date": "2016-12-30"}
]
```

## `GET /health`

```json
{"status": "ok", "model_loaded": true, "companies": 501}
```

## `GET /api/stock/screener`

Every filter is optional; they combine with AND. Shares are fractions (`0.1` is 10%).

| Parameter | Meaning |
|---|---|
| `sector` | Repeat for several, e.g. `sector=Energy&sector=Utilities` |
| `min_price`, `max_price` | Last close in dollars |
| `min_swing`, `max_swing` | Half the model's 30-day range as a share of the price |
| `min_r1m`, `max_r1m` | Change over the last 21 trading days |
| `min_volume` | Average shares traded per day over the last 21 days |
| `rsi_below`, `rsi_above` | 14-day RSI |
| `above_sma200` | `true` or `false` |
| `near_high` | Within this share of the 52-week high |
| `q` | Ticker prefix or part of the name |
| `sort` | `symbol`, `price`, `swing30`, `risk`, `r1w`, `r1m`, `r3m`, `r1y`, `volume`, `rsi`, `off_high` |
| `order`, `limit`, `offset` | `asc` or `desc`; 1 to 600; paging |

`risk` ranks every company from 1 (smallest 30-day range) to 100 (largest). Missing values sort last.

`GET /api/stock/screener?sector=Information%20Technology&max_swing=0.1&sort=r1m&order=desc&limit=1`

```json
{
  "total": 3,
  "rows": [{
    "symbol": "VRSN", "name": "Verisign", "sector": "Information Technology",
    "industry": "Internet Services & Infrastructure", "last_close": 342.37, "last_date": "2026-12-24",
    "r1w": 0.0569, "r1m": 0.0792, "r3m": 0.1919, "r1y": 0.397, "volatility": 0.2871, "avg_volume": 986200.0,
    "off_high": 0.0, "rsi": 65.849, "above_sma50": true, "above_sma200": true,
    "low30": 308.76, "mid30": 342.37, "high30": 374.21, "swing30": 0.0956, "risk": 12
  }]
}
```

## `GET /api/stock/indicators?symbol=MSFT&days=20`

Indicators are computed on the full history, so the first returned values are already warmed up. Values that do not
exist yet are `null`. Trimmed to the last two days:

```json
{
  "symbol": "MSFT",
  "candles": [
    {"time": "2026-12-23", "open": 458.58, "high": 460.32, "low": 454.6, "close": 460.21, "volume": 12493000.0},
    {"time": "2026-12-24", "open": 465.28, "high": 466.88, "low": 462.58, "close": 466.63, "volume": 7264200.0}
  ],
  "sma": {"20": [457.7965, 456.6315], "50": [496.996, 495.6548], "200": [450.1617, 450.4704]},
  "ema": {"12": [452.771, 454.9032], "26": [466.3423, 466.3636]},
  "rsi": [46.692, 49.7193],
  "macd": {"line": [-13.5713, -11.4604], "signal": [-17.087, -15.9616], "hist": [3.5157, 4.5012]},
  "bollinger": {"mid": [457.7965, 456.6315], "upper": [499.4334, 495.8398], "lower": [416.1596, 417.4232]}
}
```

The website computes the same indicators in the browser (`frontend/src/lib/indicators.ts`); both follow the formulas in
`backend/app/indicators.py`, and the tests check them against pandas.

## `GET /api/stock/compare?symbols=AAPL,MSFT&days=250`

`dates` holds the trading days all the companies share; each series starts at 0. Fewer than 2 or more than 4 tickers
returns `422`.

## `GET /api/stock/overview`

```json
{
  "date": "2026-12-24", "advancers": 442, "decliners": 60,
  "sectors": [{"sector": "Communication Services", "companies": 22, "r1d": 0.0114, "r1m": 0.0999,
               "swing30": 0.1469, "leaders": ["SKYD", "CHTR", "TMUS"], "laggards": ["RDDT", "ECHO", "TTWO"]}]
}
```

`r1d`, `r1m` and `swing30` are sector medians.
