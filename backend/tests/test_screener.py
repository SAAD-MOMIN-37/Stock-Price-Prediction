import numpy as np
import pandas as pd

from app import indicators as ind


def test_screener_filters_and_sorts(client):
    body = client.get("/api/stock/screener", params={
        "sector": "Information Technology", "max_swing": 0.1, "sort": "r1m", "order": "desc", "limit": 500}).json()
    rows = body["rows"]
    assert body["total"] == len(rows) > 0
    assert all(r["sector"] == "Information Technology" and r["swing30"] <= 0.1 for r in rows)
    r1m = [r["r1m"] for r in rows if r["r1m"] is not None]
    assert r1m == sorted(r1m, reverse=True)


def test_screener_combines_filters(client):
    rows = client.get("/api/stock/screener", params={"min_price": 50, "max_price": 100, "above_sma200": True, "rsi_below": 70, "limit": 600}).json()["rows"]
    assert all(50 <= r["last_close"] <= 100 and r["above_sma200"] and r["rsi"] < 70 for r in rows)


def test_risk_rank_spans_1_to_100(client):
    rows = client.get("/api/stock/screener", params={"sort": "risk", "limit": 600}).json()["rows"]
    assert rows[0]["risk"] == 1 and rows[-1]["risk"] == 100
    assert rows[0]["swing30"] <= rows[-1]["swing30"]


def test_indicators_line_up_with_candles(client):
    body = client.get("/api/stock/indicators", params={"symbol": "AAPL", "days": 120}).json()
    n = len(body["candles"])
    assert n == 120
    for series in (body["sma"]["200"], body["rsi"], body["macd"]["hist"], body["bollinger"]["upper"]):
        assert len(series) == n and series[-1] is not None
    c = body["candles"][-1]
    assert c["low"] <= min(c["open"], c["close"]) and c["high"] >= max(c["open"], c["close"])


def test_indicators_match_pandas():
    x = np.cumsum(np.random.default_rng(1).normal(0, 1, 300)) + 100
    s = pd.Series(x)
    assert np.nanmax(abs(ind.sma(x, 20) - s.rolling(20).mean())) < 1e-9
    assert abs(ind.ema(x, 12)[-1] - s.ewm(span=12, adjust=False).mean().iloc[-1]) < 1e-6
    _, up, _ = ind.bollinger(x)
    assert np.nanmax(abs(up - (s.rolling(20).mean() + 2 * s.rolling(20).std(ddof=0)))) < 1e-9
    r = ind.rsi(x)
    assert np.nanmin(r) >= 0 and np.nanmax(r) <= 100


def test_compare_starts_at_zero(client):
    body = client.get("/api/stock/compare", params={"symbols": "AAPL,MSFT,XOM", "days": 100}).json()
    assert len(body["dates"]) == 100 and [s["symbol"] for s in body["series"]] == ["AAPL", "MSFT", "XOM"]
    assert all(s["change"][0] == 0 for s in body["series"])
    assert client.get("/api/stock/compare", params={"symbols": "AAPL"}).status_code == 422


def test_overview_covers_every_sector(client):
    body = client.get("/api/stock/overview").json()
    assert sum(t["companies"] for t in body["sectors"]) >= 495
    assert body["advancers"] + body["decliners"] > 400
