"""Download one-minute prices for the last five trading days, for the 1-day and 5-day charts.

    python -m pipeline.intraday --out data                # writes data/minutes.parquet
    python -m pipeline.intraday --out data --only sp500   # refresh the S&P 500 and keep everyone else's bars

Yahoo keeps one-minute bars for a short time only, so each run downloads the last week again and keeps five sessions.
Times are New York wall-clock times. The model does not use this file; it reads daily prices.
"""

from __future__ import annotations

import argparse
import logging
import sys
import time
from datetime import date, timedelta
from pathlib import Path

import pandas as pd

from app.features import liquid, load_prices

log = logging.getLogger("intraday")
SESSIONS = 5
COLUMNS = ["time", "symbol", "open", "high", "low", "close", "volume"]


def last_sessions(p: pd.DataFrame, n: int = SESSIONS) -> pd.DataFrame:
    """Keep the regular trading hours of the latest n trading days, one row per symbol and minute."""
    minute = p["time"].dt.hour * 60 + p["time"].dt.minute
    p = p[(minute >= 570) & (minute < 960) & (p["close"] > 0)]  # 9:30 up to, not including, 16:00
    days = p["time"].dt.normalize()
    keep = sorted(days.unique())[-n:]
    p = p[days.isin(keep)]
    return p.drop_duplicates(["symbol", "time"], keep="last").sort_values(["symbol", "time"]).reset_index(drop=True)


def bars(p: pd.DataFrame, minutes: int) -> pd.DataFrame:
    """Join one company's one-minute rows into longer bars. Bars start at 9:30, so none spans two days."""
    out = p.groupby(p["time"].dt.floor(f"{minutes}min"), sort=True).agg(
        open=("open", "first"), high=("high", "max"), low=("low", "min"), close=("close", "last"), volume=("volume", "sum"))
    return out.reset_index()


def download(symbols: list[str], start: str, batch: int = 40) -> pd.DataFrame:
    from openbb import obb  # imported here: slow, and only needed for downloads

    frames = []
    for i in range(0, len(symbols), batch):
        chunk = symbols[i:i + batch]
        for attempt in range(3):
            try:
                df = obb.equity.price.historical(symbol=",".join(chunk), provider="yfinance", start_date=start, interval="1m").to_df()
                break
            except Exception as e:  # network hiccups, Yahoo rate limits
                log.warning("batch %d failed (%s), retry %d", i // batch, e, attempt + 1)
                time.sleep(5 * (attempt + 1))
        else:
            log.error("giving up on %s", chunk)
            continue
        if "symbol" not in df.columns:
            df["symbol"] = chunk[0]
        frames.append(df.reset_index().rename(columns={"date": "time"})[COLUMNS])
        log.info("%d/%d symbols", min(i + batch, len(symbols)), len(symbols))
    if not frames:
        return pd.DataFrame(columns=COLUMNS)
    p = pd.concat(frames, ignore_index=True)
    p["time"] = pd.to_datetime(p["time"])
    return p


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", default="data")
    ap.add_argument("--only", choices=["all", "sp500"], default="all")
    a = ap.parse_args()
    logging.basicConfig(level=logging.INFO, format="%(levelname)s %(message)s")
    out = Path(a.out)
    companies = pd.read_csv(out / "companies.csv", keep_default_na=False)
    symbols = companies["symbol"].tolist()
    if "sp500" in companies.columns:
        members = set(companies.loc[companies["sp500"].astype(bool), "symbol"])
        if a.only == "sp500":
            symbols = sorted(members)
        else:  # the site shows only stocks that trade enough, so the others need no minutes
            keep = liquid(load_prices(out / "prices.parquet"), members)
            symbols = [s for s in symbols if s in keep]
    new = download(symbols, (date.today() - timedelta(days=7)).isoformat())
    if new["symbol"].nunique() < 0.9 * len(symbols):
        sys.exit(f"Only {new['symbol'].nunique()} of {len(symbols)} companies have minute prices; keeping the previous file.")
    path = out / "minutes.parquet"
    if path.exists():  # a holiday week can leave fewer than five sessions in the download
        new = pd.concat([pd.read_parquet(path), new], ignore_index=True)
    new = last_sessions(new)
    new.to_parquet(path, index=False)
    log.info("saved %d rows, %d symbols, %s to %s", len(new), new["symbol"].nunique(), new["time"].min(), new["time"].max())


if __name__ == "__main__":
    main()
