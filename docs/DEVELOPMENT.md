# Development

## Run the site

```bash
cd backend
pip install -r requirements.txt -r pipeline/requirements.txt
python -m pipeline.fetch --out data                     # about 5 minutes the first time
python scripts/export_static.py ../frontend/public/data

cd ../frontend
npm ci
npm run dev                                             # http://localhost:3004
npm test                                                # levels, rules, practice account and alerts
```

The site reads the JSON in `frontend/public/data`, so it needs no API. That folder is not committed: the daily workflow
rebuilds it.

## Update the prices

```bash
cd backend
python -m pipeline.fetch --out data --days 40           # merge the last 40 days into data/prices.parquet
```

Without `--universe` this covers the S&P 500. Add `--universe all --start 2023-06-01` for every US-listed company, which
is what the site uses; the first download takes much longer, and later ones with `--days 10` are quick.

The company list comes from Nasdaq's symbol directory, S&P 500 members from Wikipedia, and prices from Yahoo Finance
through OpenBB, with no API key. The script stops with an error if too few companies come back (95% for the S&P 500, 80%
for all), so a bad download never reaches the site.

## Run the API

```bash
cd backend
pip install -r requirements-dev.txt
python run.py                                           # http://127.0.0.1:8004/docs
pytest -q
```

The API uses `backend/data` when it exists (`DATA_DIR` overrides it). The tests always use the bundled 2010-2016
snapshot in `backend/models`, so their expected values never move. Set `ALLOWED_ORIGINS` (comma separated) if the site
runs somewhere other than `localhost:3004`.

## Retrain the model

Needs PyTorch and a GPU: on two T4s the sweep and the final training take several hours, too long for GitHub's free
runners, so retraining is done by hand. First download the full history with
`python -m pipeline.fetch --out data --universe all`.

```bash
cd training
pip install -r requirements.txt

# 1. Choose the networks, then a greedy ensemble search
python tune.py --prices ../backend/data/prices.parquet --out ../backend/models --stride 3 --val-stride 2

# 2. Train the chosen recipe, calibrate, score the test months once, and export
python train.py --prices ../backend/data/prices.parquet --out ../backend/models --config ../backend/models/model_config.json --stride 3
```

`tune.py` writes `training/tuning.json` (every result) and `backend/models/model_config.json` (the winner, one network
or an average of several). It only uses the training and validation months. `train.py` writes `trendlens.onnx`,
`calibration.json`, `report.json` and `backtest.json` into `backend/models`. Commit those files and `model_config.json`:
the prices workflow uses them as they are.

`python train.py --archs gru,lstm,tcn,transformer` still runs the older, quicker comparison of four default-sized
networks without the sweep.

## Deploy

Pushing to `main`, and every weekday at 22:30 UTC, the **Prices and deploy** workflow downloads prices, runs the
tests, rebuilds the site data and deploys to Cloudflare Pages. It needs two repository secrets:

| Secret | Where to get it |
|---|---|
| `CLOUDFLARE_API_TOKEN` | Cloudflare dashboard → My Profile → API Tokens → Create Token → "Edit Cloudflare Workers" template (it includes Pages) |
| `CLOUDFLARE_ACCOUNT_ID` | Cloudflare dashboard → Workers & Pages → the account ID on the right |

Without the token the workflow still builds and tests, and skips the deploy with a warning.

By hand:

```bash
cd frontend
npm run build
npx wrangler pages deploy dist --project-name saad-stock-forecast --branch main
```
