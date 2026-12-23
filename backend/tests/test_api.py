def test_health(client):
    body = client.get("/health").json()
    assert body["model_loaded"] and body["companies"] == 501


def test_forecast_matches_original_service(client):
    # Values the original per-request loop returned for MSFT before the refactor.
    body = client.get("/api/stock/predict", params={"symbol": "msft", "days": 3}).json()
    assert body["symbol"] == "MSFT" and body["last_close"] == 62.14 and body["last_date"] == "2016-12-30"
    assert body["forecast"] == [64.32, 64.44, 64.52]
    assert body["predicted_close"] == 64.52 and len(body["history"]) == 120


def test_shorter_horizon_is_prefix(client):
    long = client.get("/api/stock/predict", params={"symbol": "XOM", "days": 60}).json()["forecast"]
    short = client.get("/api/stock/predict", params={"symbol": "XOM", "days": 10}).json()["forecast"]
    assert short == long[:10] and long[-1] == 108.67


def test_validation(client):
    assert client.get("/api/stock/predict", params={"symbol": "MSFT", "days": 0}).status_code == 422
    assert client.get("/api/stock/predict", params={"symbol": "MSFT", "days": 61}).status_code == 422
    r = client.get("/api/stock/predict", params={"symbol": "NOPE"})
    assert r.status_code == 404 and "search" in r.json()["detail"]


def test_search_and_companies(client):
    hits = client.get("/api/stock/search", params={"q": "microsoft"}).json()
    assert hits[0]["symbol"] == "MSFT"
    assert client.get("/api/stock/search", params={"q": "MS"}).json()[0]["symbol"].startswith("MS")
    assert len(client.get("/api/stock/companies").json()) == 501
