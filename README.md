# Close/Forecast: S&P 500 price forecasts

**Live:** https://saad-stock-forecast.pages.dev

Pick any of 501 S&P 500 companies and see a GRU + LSTM network's forecast for up to 60 trading days after the last
close in the dataset (30 December 2016), drawn on top of the price history.

> A learning project. Forecasts are not financial advice.

## How it works

- **Model:** stacked GRU + LSTM trained on daily closing prices, with one scaler per company.
- **Forecast:** recursive. Each predicted day is fed back in to predict the next, so a 10-day forecast is the first ten
  days of the 60-day one.
- **Website:** forecasts for every company are computed ahead of time by `backend/scripts/export_static.py` with the
  same code the API uses, so the site is static and fast.

## Run locally

```bash
# API on http://localhost:8004 (also serves the built site)
cd backend
python -m venv .venv && . .venv/bin/activate        # Windows: .venv\Scripts\activate
pip install -r requirements-dev.txt
pytest -q
python run.py

# Frontend with hot reload
cd frontend
npm install
npm run dev
```

Regenerate the website's data after retraining:

```bash
cd backend
python scripts/export_static.py ../frontend/public/data
```

## API

| Method | Path | Returns |
|---|---|---|
| GET | `/health` | model status and company count |
| GET | `/api/stock/companies` | every company with its last close |
| GET | `/api/stock/search?q=micro&limit=20` | matching tickers and names |
| GET | `/api/stock/predict?symbol=MSFT&days=30&history=120` | forecast, change, recent history (`days` 1 to 60) |

## Stack

TensorFlow/Keras, scikit-learn, pandas, FastAPI, React, TypeScript, Vite, Cloudflare Pages.

Built by [Saad Momin](https://github.com/SAAD-MOMIN-37).
