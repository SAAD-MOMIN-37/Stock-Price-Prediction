import pandas as pd

from pipeline.intraday import bars, last_sessions


def frame(times, close):
    return pd.DataFrame({"time": pd.to_datetime(times), "symbol": "AAA", "open": close, "high": [c + 1 for c in close],
                         "low": [c - 1 for c in close], "close": close, "volume": 10})


def test_only_regular_hours_of_the_latest_sessions_are_kept():
    days = pd.bdate_range("2026-12-14", periods=7)
    times = [d + pd.Timedelta(minutes=m) for d in days for m in (569, 570, 959, 960)]
    got = last_sessions(pd.concat([frame(times, [5.0] * len(times))] * 2))  # the second copy must not add rows
    assert got["time"].dt.normalize().nunique() == 5
    assert set(got["time"].dt.strftime("%H:%M")) == {"09:30", "15:59"}
    assert len(got) == 10


def test_longer_bars_take_first_open_last_close_and_extremes():
    p = frame([f"2026-12-24 09:{m}" for m in range(30, 40)], [float(c) for c in (10, 14, 9, 11, 12, 20, 21, 22, 19, 18)])
    b = bars(p, 5)
    assert b["time"].dt.strftime("%H:%M").tolist() == ["09:30", "09:35"]
    assert b.iloc[0][["open", "high", "low", "close", "volume"]].tolist() == [10, 15, 8, 12, 50]
    assert b.iloc[1]["close"] == 18
