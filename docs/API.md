# API

The FastAPI service answers from memory: the model and all prices load once at start-up. Interactive docs are at
`/docs` when it runs (`python run.py`, port 8004). Only `GET` is allowed. Examples below are real responses.

| Endpoint | Returns |
|---|---|
| `GET /health` | Whether the model loaded, and how many companies |
| `GET /api/stock/companies` | Every company with its last close |
| `GET /api/stock/search?q=&limit=` | Companies whose ticker starts with, or name contains, `q` |
| `GET /api/stock/predict?symbol=&days=&history=` | The range for the next `days` (1 to 60) trading days, plus `history` (1 to 500) past closes |
| `GET /api/stock/backtest?symbol=` | The held-out model's forecast from 5 October 2016 next to what happened |
| `GET /api/stock/report` | Test results by horizon, against "no change" and the simple rule |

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
