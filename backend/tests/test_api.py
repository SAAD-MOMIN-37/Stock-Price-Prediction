import numpy as np


def test_health(client):
    body = client.get("/health").json()
    assert body["model_loaded"] and body["companies"] >= 495


def test_forecast_shape_and_order(client):
    body = client.get("/api/stock/predict", params={"symbol": "msft", "days": 30}).json()
    assert body["symbol"] == "MSFT" and body["last_close"] == 62.14 and body["last_date"] == "2016-12-30"
    lo, mid, hi = (np.array(body[k]) for k in ("forecast_low", "forecast", "forecast_high"))
    assert len(mid) == 30 and len(body["history"]) == 120
    assert (lo <= mid).all() and (mid <= hi).all()
    assert body["low"] == lo[-1] and body["high"] == hi[-1] and body["predicted_close"] == mid[-1]


def test_range_widens_with_time(client):
    body = client.get("/api/stock/predict", params={"symbol": "XOM", "days": 60}).json()
    width = np.array(body["forecast_high"]) - np.array(body["forecast_low"])
    assert width[-1] > width[0] * 3


def test_forecasts_are_plausible_for_every_company(client):
    # The old model forecast +128% in 30 days for some companies. A 60-day middle forecast this far out is a bug.
    for c in client.get("/api/stock/companies").json():
        body = client.get("/api/stock/predict", params={"symbol": c["symbol"], "days": 60}).json()
        assert abs(body["change_pct"]) < 25, (c["symbol"], body["change_pct"])


def test_shorter_horizon_is_prefix(client):
    long = client.get("/api/stock/predict", params={"symbol": "XOM", "days": 60}).json()
    short = client.get("/api/stock/predict", params={"symbol": "XOM", "days": 10}).json()
    for k in ("forecast", "forecast_low", "forecast_high"):
        assert short[k] == long[k][:10]


def test_splits_are_undone(client):
    # Apple split 7-for-1 on 9 June 2014; adjusted history should not halve or worse overnight.
    h = np.array(client.get("/api/stock/predict", params={"symbol": "AAPL", "history": 500}).json()["history"])
    assert np.abs(np.diff(np.log(h))).max() < 0.25


def test_backtest_and_report(client):
    b = client.get("/api/stock/backtest", params={"symbol": "MSFT"}).json()
    assert len(b["actual"]) == len(b["mid"]) == 60 and 0 <= b["inside_range"] <= 1
    r = client.get("/api/stock/report").json()
    assert r["companies"] > 400 and 0.6 < r["inside_range"] < 0.95
    assert set(r["by_horizon"]) >= {"1", "30", "60"}


def test_validation(client):
    assert client.get("/api/stock/predict", params={"symbol": "MSFT", "days": 0}).status_code == 422
    assert client.get("/api/stock/predict", params={"symbol": "MSFT", "days": 61}).status_code == 422
    r = client.get("/api/stock/predict", params={"symbol": "NOPE"})
    assert r.status_code == 404 and "search" in r.json()["detail"]


def test_search_and_companies(client):
    hits = client.get("/api/stock/search", params={"q": "microsoft"}).json()
    assert hits[0]["symbol"] == "MSFT"
    assert client.get("/api/stock/search", params={"q": "MS"}).json()[0]["symbol"].startswith("MS")
