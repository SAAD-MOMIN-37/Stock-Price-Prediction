import numpy as np
import pandas as pd

from app.features import index_members, liquid, market_returns
from pipeline.fetch import add_sectors, rescaled


def test_thinly_traded_stocks_are_left_out_but_members_stay():
    days = pd.bdate_range("2026-01-01", periods=60).strftime("%Y-%m-%d")
    rows = [(d, s, c, v) for d in days for s, c, v in (("BIG", 50, 1e6), ("PENNY", 0.2, 1e9), ("QUIET", 20, 100), ("MEMBER", 20, 100))]
    p = pd.DataFrame(rows, columns=["date", "symbol", "close", "volume"])
    assert liquid(p, {"MEMBER"}) == {"BIG", "MEMBER"}


def test_market_average_uses_index_members_only():
    r = np.array([[0.01, 0.03, 0.9]])
    assert np.isclose(market_returns(r, np.array([True, True, False]))[0], 0.02)


def test_a_split_is_noticed_and_an_unfinished_day_is_not():
    days = ["2026-12-21", "2026-12-22", "2026-12-23"]
    old = pd.DataFrame({"date": days * 2, "symbol": ["SPLIT"] * 3 + ["SAME"] * 3, "close": [100, 102, 104, 50, 51, 52]})
    new = pd.DataFrame({"date": days * 2, "symbol": ["SPLIT"] * 3 + ["SAME"] * 3, "close": [10, 10.2, 10.4, 50, 51, 60]})
    assert rescaled(old, new) == ["SPLIT"]


def test_ticker_na_is_not_read_as_missing(tmp_path):
    (tmp_path / "companies.csv").write_text("symbol,name,sp500\nNA,Nano Labs,False\nAAPL,Apple,True\n")
    assert index_members(["AAPL", "NA"], tmp_path / "prices.parquet").tolist() == [True, False]


def test_sectors_are_filled_only_where_missing():
    c = pd.DataFrame({"symbol": ["AAPL", "SMALL", "NEW"], "sector": ["Information Technology", "Unclassified", "Unclassified"], "industry": ["Phones", "NYSE", "NYSE"]})
    p = pd.DataFrame({"symbol": ["AAPL", "SMALL"], "sector": ["Other", "Energy"]})
    got = add_sectors(c, p)
    assert got["sector"].tolist() == ["Information Technology", "Energy", "Unclassified"]
    assert got["industry"].tolist() == ["Phones", "NYSE", "NYSE"]


def test_share_wording_is_removed_from_names():
    from pipeline.fetch import tidy

    for raw, name in {
        "Galaxy Digital Inc. - Class A common stock": "Galaxy Digital Inc.",
        "Brookfield Corporation Ltd. Class A Limited Voting Shares": "Brookfield Corporation Ltd.",
        "ASML Holding N.V. - New York Registry Shares": "ASML Holding N.V.",
        "Ascendis Pharma A/S - Ordinary Share": "Ascendis Pharma A/S",
        "Bar Harbor Bankshares, Inc.": "Bar Harbor Bankshares, Inc.",
        "New Oriental Group, Inc. Sponsored ADR representing 10 Ordinary Share (Cayman Islands)": "New Oriental Group, Inc.",
        "First Commonwealth Financial Corporation": "First Commonwealth Financial Corporation",
        "BRP Inc. - Common": "BRP Inc.",
        "CoinShares PLC": "CoinShares PLC",
        "Alphabet Inc. (Class A)": "Alphabet Inc. (Class A)",
    }.items():
        assert tidy(raw) == name
