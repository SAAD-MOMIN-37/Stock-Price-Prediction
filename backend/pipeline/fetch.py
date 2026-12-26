"""Download the S&P 500 list and daily prices.

    python -m pipeline.fetch --out data            # full history from 2010
    python -m pipeline.fetch --out data --universe all   # every US-listed common stock, not only the S&P 500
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
import re
import sys
import time
from datetime import date, datetime, time as dtime, timedelta, timezone
from pathlib import Path
from zoneinfo import ZoneInfo

import pandas as pd
import requests

log = logging.getLogger("fetch")
WIKI = "https://en.wikipedia.org/wiki/List_of_S%26P_500_companies"
SYMDIR = "https://www.nasdaqtrader.com/dynamic/SymDir/"
# Security names that are not ordinary shares: warrants, rights, units, preferreds, notes and similar.
NOT_COMMON = (r"\bWarrants?\b|\bRights?\b|\bUnits?\b|Preferred|Pfd|Depositary Shares? (?:each )?representing (?:a )?"
              r"(?:1/|one[- ]\w+th)|\bNotes? due\b|Debentures?|Subordinated|% |Trust Preferred|When Issued|\bETN\b")
HEADERS = {"User-Agent": "TrendLens data pipeline (learning project)"}
BATCH = 40
UNKNOWN = "Unclassified"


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


SHARE_WORDS = re.compile(
    r"\s*(-\s*)?(\b(Class [A-Z]\d? )?((New York Registry|(Subordinate|Limited|Multiple|Non)[ -]Voting|Voting|Common|Ordinary|"
    r"(American|Global) Deposit[ao]ry) (Stock|Shares?|Receipts?)\b|Shares? of Beneficial Interest)"
    r"|\b(Spons\w+ )?AD[RS]s?\b|\bClass [A-Z] (Shares )?Representing|\(each representing).*$"
    r"|\s*(-\s*)?\b(Class|Series) [A-Z]( Shares| Non-Voting| Voting| Common| Limited| Subordinate)?$"
    r"|\s+(-\s*)?(Common|Voting)( New| Stcok| \(Canada\))?$", re.IGNORECASE)


def tidy(name):
    """The company's name without the share wording exchanges add: 'Bumble Inc. - common stock' is 'Bumble Inc.'"""
    out = re.sub(r"\s+", " ", str(name)).strip()
    while (cut := SHARE_WORDS.sub("", out).strip(" -,")) and cut != out:  # some names carry two layers of it
        out = cut
    return out


def listed() -> pd.DataFrame:
    """Every common stock and ADR listed on NASDAQ, NYSE, NYSE American and NYSE Arca, from Nasdaq's official symbol
    directory. ETFs, test issues, warrants, rights, units, preferreds and notes are dropped. S&P 500 members keep their
    GICS sector and industry from Wikipedia; the rest are labelled by exchange until a sector source is added."""
    def read(name: str) -> pd.DataFrame:
        text = requests.get(SYMDIR + name, headers=HEADERS, timeout=30).text
        return pd.read_csv(io.StringIO(text), sep="|", keep_default_na=False, na_values=[""]).iloc[:-1]  # "NA" is a ticker  # last line is a file-creation footer

    n = read("nasdaqlisted.txt").rename(columns={"Symbol": "sym", "Security Name": "name"})
    n["exchange"] = "NASDAQ"
    o = read("otherlisted.txt").rename(columns={"ACT Symbol": "sym", "Security Name": "name"})
    o["exchange"] = o["Exchange"].map({"N": "NYSE", "A": "NYSE American", "P": "NYSE Arca", "Z": "Cboe BZX", "V": "IEX"})
    t = pd.concat([n, o], ignore_index=True)
    t = t[(t["Test Issue"] == "N") & (t["ETF"] == "N") & t["sym"].notna()]
    t = t[~t["name"].str.contains(NOT_COMMON, case=False, regex=True, na=False)]
    t = t[~t["sym"].str.contains(r"[\$\^=]", regex=True)]
    if "Financial Status" in t:  # NASDAQ flags deficient, delinquent and bankrupt issuers; keep normal ones only
        t = t[t["Financial Status"].isna() | (t["Financial Status"] == "N")]
    t["symbol"] = t["sym"].str.replace(".", "-", regex=False).str.strip()  # Yahoo writes BRK.B as BRK-B
    t["name"] = t["name"].map(tidy)
    out = t[["symbol", "name", "exchange"]].drop_duplicates("symbol")
    sp = constituents()
    out = out.merge(sp[["symbol", "sector", "industry"]], on="symbol", how="left")
    out["sp500"] = out["sector"].notna()
    out["sector"] = out["sector"].fillna(UNKNOWN)
    out["industry"] = out["industry"].fillna(out["exchange"])
    missing = sp[~sp["symbol"].isin(out["symbol"])].assign(exchange="NYSE", sp500=True)  # never lose an index member
    out = pd.concat([out, missing], ignore_index=True)
    if len(out) < 4000:
        raise RuntimeError(f"Only {len(out)} listed stocks parsed; the symbol directory format may have changed.")
    return out.sort_values("symbol").reset_index(drop=True)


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


# Yahoo's sector names, in the words the S&P 500 list uses, so one filter covers every company.
GICS = {
    "Basic Materials": "Materials", "Consumer Cyclical": "Consumer Discretionary", "Consumer Defensive": "Consumer Staples",
    "Financial Services": "Financials", "Healthcare": "Health Care", "Technology": "Information Technology",
}
YAHOO_SECTORS = ["Basic Materials", "Communication Services", "Consumer Cyclical", "Consumer Defensive", "Energy", "Financial Services",
                 "Healthcare", "Industrials", "Real Estate", "Technology", "Utilities"]
YAHOO_EXCHANGES = ["NMS", "NGM", "NCM", "NYQ", "ASE", "PCX", "BTS"]


def profiles(pause: float = 1.0) -> pd.DataFrame:
    """Sector and market value in dollars of every US-listed company, from Yahoo's stock screener: 250 companies per
    request, so the whole market takes about 30 requests instead of one per company."""
    import yfinance as yf

    q = yf.EquityQuery
    rows = []
    for sector in YAHOO_SECTORS:
        query = q("and", [q("eq", ["region", "us"]), q("eq", ["sector", sector]), q("is-in", ["exchange", *YAHOO_EXCHANGES])])
        offset, total = 0, 1
        while offset < total:
            try:
                r = yf.screen(query, size=250, offset=offset, sortField="intradaymarketcap", sortAsc=False)
            except Exception as e:  # optional: the site works without them
                log.warning("screener stopped at %s, %d (%s)", sector, offset, str(e)[:200])
                break
            total = r.get("total") or 0
            rows += [(x["symbol"], x.get("marketCap"), GICS.get(sector, sector)) for x in r["quotes"]]
            offset += 250
            time.sleep(pause)
    return pd.DataFrame(rows, columns=["symbol", "market_cap", "sector"]).drop_duplicates("symbol")


def add_sectors(companies: pd.DataFrame, p: pd.DataFrame) -> pd.DataFrame:
    """Fill in the sector of companies outside the S&P 500, whose own list has none."""
    found = companies["symbol"].map(p.set_index("symbol")["sector"])
    return companies.assign(sector=companies["sector"].where((companies["sector"] != UNKNOWN) | found.isna(), found))


def rescaled(old: pd.DataFrame, new: pd.DataFrame) -> list[str]:
    """Symbols whose saved prices no longer match a fresh download of the same days. Yahoo rewrites a stock's whole
    history after a split, so the saved part has to be downloaded again or the chart shows a crash that never happened."""
    both = old[["date", "symbol", "close"]].merge(new[["date", "symbol", "close"]], on=["date", "symbol"], suffixes=("_old", "_new"))
    # The newest saved day may have been an unfinished trading day, so its price is allowed to differ.
    both = both[both["date"] < old["date"].max()]
    ratio = (both["close_new"] / both["close_old"]).groupby(both["symbol"]).median()
    return sorted(ratio[(ratio - 1).abs() > 0.02].index)


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", default="data")
    ap.add_argument("--start", default="2010-01-01")
    ap.add_argument("--universe", choices=["sp500", "all"], default="sp500", help="S&P 500 only, or every US-listed stock")
    ap.add_argument("--only", choices=["all", "sp500"], default="all",
                    help="with --days: refresh only the S&P 500 members and keep everyone else's rows (the intraday runs)")
    ap.add_argument("--days", type=int, default=0, help="only fetch this many recent days and merge")
    ap.add_argument("--market-open", action="store_true", help="only print whether New York is in trading hours")
    a = ap.parse_args()
    if a.market_open:
        print("yes" if market_open() else "no")
        return
    logging.basicConfig(level=logging.INFO, format="%(levelname)s %(message)s")
    out = Path(a.out)
    out.mkdir(parents=True, exist_ok=True)

    companies = listed() if a.universe == "all" else constituents()
    log.info("%d companies", len(companies))
    known = out / "profiles.csv"
    if known.exists() and "sp500" in companies.columns:
        companies = add_sectors(companies, pd.read_csv(known, keep_default_na=False, na_values=[""]))
    companies.to_csv(out / "companies.csv", index=False)

    start = (date.today() - timedelta(days=a.days)).isoformat() if a.days else a.start
    wanted = companies
    if a.only == "sp500" and "sp500" in companies.columns:
        wanted = companies[companies["sp500"].astype(bool)]
    fetched = wanted["symbol"].tolist()
    new = history(fetched, start)
    path = out / "prices.parquet"
    if a.days and path.exists():
        old = pd.read_parquet(path)
        changed = rescaled(old, new)
        if changed:
            log.info("splits: downloading the full history of %s", ", ".join(changed))
            again = history(changed, old["date"].min())
            old = old[~old["symbol"].isin(again["symbol"])]
            new = pd.concat([new[~new["symbol"].isin(again["symbol"])], again], ignore_index=True)
        stale = (old["date"] >= start) & old["symbol"].isin(fetched)  # only replace what this run downloaded
        new = pd.concat([old[~stale], new], ignore_index=True)
        new = new.drop_duplicates(["date", "symbol"], keep="last").sort_values(["symbol", "date"]).reset_index(drop=True)
    new.to_parquet(path, index=False)
    now = datetime.now(timezone.utc)
    (out / "fetch.json").write_text(json.dumps({
        "fetched_at": now.isoformat(timespec="minutes"),
        "intraday": market_open(now) and new["date"].max() == now.astimezone(NY).date().isoformat(),
    }))
    if a.only == "all":
        p = profiles()
        log.info("%d company sectors and values", len(p))
        if len(p) > 0.6 * len(companies):  # otherwise keep the last good file
            p.to_csv(known, index=False)
            if "sp500" in companies.columns:
                add_sectors(companies, p).to_csv(out / "companies.csv", index=False)
    got = new["symbol"].nunique()
    log.info("saved %d rows, %d symbols, %s to %s", len(new), got, new["date"].min(), new["date"].max())
    fresh = new.loc[(new["date"] >= start) & new["symbol"].isin(fetched), "symbol"].nunique()
    need = 0.80 if a.universe == "all" else 0.95  # small and new listings often have no Yahoo history
    if fresh < need * len(fetched):
        sys.exit(f"Only {fresh} of {len(fetched)} companies have fresh prices; not trusting this download.")


if __name__ == "__main__":
    main()
