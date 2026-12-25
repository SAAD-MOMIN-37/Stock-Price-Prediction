# Development

## Run the site

```bash
cd frontend
npm ci
npm run dev          # http://localhost:3004
```

The site reads the JSON in `frontend/public/data`, so it works without the API.

## Run the API

```bash
cd backend
python -m venv .venv && .venv/Scripts/activate   # macOS/Linux: source .venv/bin/activate
pip install -r requirements-dev.txt
python run.py        # http://127.0.0.1:8004/docs
pytest -q
```

Set `ALLOWED_ORIGINS` (comma separated) if the site runs somewhere other than `localhost:3004`.

## Retrain the model

Needs PyTorch. A GPU helps (about 10 minutes on an RTX 3050) but the CPU works too.

```bash
cd training
pip install -r requirements.txt
python train.py --prices ../backend/models/prices.csv --out ../backend/models
```

This writes `trendlens.onnx`, `calibration.json`, `report.json` and `backtest.json` into `backend/models`, and prints the test results.

Then refresh the site data:

```bash
cd backend
python scripts/export_static.py ../frontend/public/data
```

## Deploy

```bash
cd frontend
npm run build
npx wrangler pages deploy dist --project-name saad-stock-forecast --branch main
```
