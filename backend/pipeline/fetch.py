"""Download the S&P 500 list and daily prices.

    python -m pipeline.fetch --out data            # full history from 2010
    python -m pipeline.fetch --out data --days 7   # only recent days, merged into the existing file
    python -m pipeline.fetch --market-open         # print "yes" if New York is in trading hours, else "no"

During trading hours Yahoo's daily bar for today is the price so far (about 15 minutes delayed). Each run replaces it,
so the last candle moves through the day and becomes the real close after 16:00 New York time.

Prices come from OpenBB's yfinance provider (no API key). They are adjusted for splits by Yahoo. The company list
and sectors come from Wikipedia's "List of S&P 500 companies" page.
"""

from __future__ import annotations

import argparse
import io
import json
import logging
import sys
import time
from datetime import date, datetime, time as dtime, timedelta, timezone
from pathlib import Path
from zoneinfo import ZoneInfo

import pandas as pd
import requests

log = logging.getLogger("fetch")
WIKI = "https://en.wikipedia.org/wiki/List_of_S%26P_500_companies"
HEADERS = {"User-Agent": "TrendLens data pipeline (learning project)"}
BATCH = 40


NY = ZoneInfo("America/New_York")


def market_open(now: datetime | None = None) -> bool:
    """Regular US trading hours, 9:30 to 16:00 New York time on weekdays. Exchange holidays are not known here;
    on a holiday Yahoo simply has no bar for today, so a run changes nothing."""
    t = (now or datetime.now(timezone.utc)).astimezone(NY)
    return t.weekday() < 5 and dtime(9, 30) <= t.time() <= dtime(16, 0)


def constituents() -> pd.DataFrame:
    """Ticker, name, sector and sub-industry for every current S&P 500 company."""
    html = requests.get(WIKI, headers=HEADERS, timeout=30).text
    t = pd.read_html(io.StringIO(html), attrs={"id": "constituents"})[0]
    out = pd.DataFrame({
        "symbol": t["Symbol"].str.replace(".", "-", regex=False).str.strip(),  # Yahoo writes BRK.B as BRK-B
        "name": t["Security"].str.strip(),
        "sector": t["GICS Sector"].str.strip(),
        "industry": t["GICS Sub-Industry"].str.strip(),
    })
    if len(out) < 480:
        raise RuntimeError(f"Only {len(out)} companies parsed from Wikipedia; the page layout may have changed.")
    return out.drop_duplicates("symbol").sort_values("symbol").reset_index(drop=True)


def history(symbols: list[str], start: str) -> pd.DataFrame:
    """Daily OHLCV for the symbols, in batches. Symbols that fail are skipped and logged."""
    from openbb import obb  # imported here: slow, and only needed for downloads

    frames = []
    for i in range(0, len(symbols), BATCH):
        chunk = symbols[i:i + BATCH]
        for attempt in range(3):
            try:
                df = obb.equity.price.historical(symbol=",".join(chunk), provider="yfinance", start_date=start, interval="1d").to_df()
                break
            except Exception as e:  # network hiccups, Yahoo rate limits
                log.warning("batch %d failed (%s), retry %d", i // BATCH, e, attempt + 1)
                time.sleep(5 * (attempt + 1))
        else:
            log.error("giving up on %s", chunk)
            continue
        if "symbol" not in df.columns:  # a single symbol comes back without the column
            df["symbol"] = chunk[0]
        frames.append(df.reset_index()[["date", "symbol", "open", "high", "low", "close", "volume"]])
        log.info("%d/%d symbols", min(i + BATCH, len(symbols)), len(symbols))
    p = pd.concat(frames, ignore_index=True)
    p["date"] = pd.to_datetime(p["date"]).dt.strftime("%Y-%m-%d")
    p = p.dropna(subset=["close"])
    p = p[p["close"] > 0]
    return p.drop_duplicates(["date", "symbol"], keep="last").sort_values(["symbol", "date"]).reset_index(drop=True)


def company_sizes(symbols: list[str]) -> pd.DataFrame:
    """Market value of each company in dollars, for the heatmap's tile sizes."""
    from openbb import obb

    frames = []
    for i in range(0, len(symbols), BATCH):
        try:
            df = obb.equity.profile(symbol=",".join(symbols[i:i + BATCH]), provider="yfinance").to_df().reset_index()
            frames.append(df[["symbol", "market_cap"]])
        except Exception as e:  # sizes are optional: the heatmap falls back to trading value
            log.warning("sizes batch %d failed (%s)", i // BATCH, e)
    return pd.concat(frames, ignore_index=True).dropna() if frames else pd.DataFrame(columns=["symbol", "market_cap"])


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", default="data")
    ap.add_argument("--start", default="2010-01-01")
    ap.add_argument("--days", type=int, default=0, help="only fetch this many recent days and merge")
    ap.add_argument("--market-open", action="store_true", help="only print whether New York is in trading hours")
    a = ap.parse_args()
    if a.market_open:
        print("yes" if market_open() else "no")
        return
    logging.basicConfig(level=logging.INFO, format="%(levelname)s %(message)s")
    out = Path(a.out)
    out.mkdir(parents=True, exist_ok=True)

    companies = constituents()
    companies.to_csv(out / "companies.csv", index=False)
    log.info("%d companies", len(companies))

    start = (date.today() - timedelta(days=a.days)).isoformat() if a.days else a.start
    new = history(companies["symbol"].tolist(), start)
    path = out / "prices.parquet"
    if a.days and path.exists():
        old = pd.read_parquet(path)
        new = pd.concat([old[old["date"] < start], new], ignore_index=True)
        new = new.drop_duplicates(["date", "symbol"], keep="last").sort_values(["symbol", "date"]).reset_index(drop=True)
    new.to_parquet(path, index=False)
    now = datetime.now(timezone.utc)
    (out / "fetch.json").write_text(json.dumps({
        "fetched_at": now.isoformat(timespec="minutes"),
        "intraday": market_open(now) and new["date"].max() == now.astimezone(NY).date().isoformat(),
    }))
    sizes = out / "sizes.csv"
    if not sizes.exists() or time.time() - sizes.stat().st_mtime > 20 * 3600:  # once a day is enough
        caps = company_sizes(companies["symbol"].tolist())
        if len(caps) > 0.9 * len(companies):
            caps.to_csv(sizes, index=False)
        log.info("%d company sizes", len(caps))
    got = new["symbol"].nunique()
    log.info("saved %d rows, %d symbols, %s to %s", len(new), got, new["date"].min(), new["date"].max())
    if got < 0.95 * len(companies):
        sys.exit(f"Only {got} of {len(companies)} companies have prices; not trusting this download.")


if __name__ == "__main__":
    main()
