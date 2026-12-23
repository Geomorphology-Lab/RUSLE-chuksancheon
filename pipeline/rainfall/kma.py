"""KMA API Hub client for hourly AWS rainfall (station 844).

The key is read from KMA_API_KEY only and is stripped from every error message.
Missing codes (-9, -99.9, ...) and absent hours become NaN, never 0 mm.
"""

from __future__ import annotations

import argparse
import logging
import os
import sys
from datetime import datetime, timedelta
from pathlib import Path
from typing import Any
from zoneinfo import ZoneInfo

import pandas as pd
import requests

from pipeline.common import config

log = logging.getLogger("rainfall")


class KmaError(RuntimeError):
    pass


def parse(text: str, cfg: dict[str, Any]) -> dict[pd.Timestamp, float]:
    """Parse a typ01 text response using its commented header line, not fixed column positions."""
    cols = cfg["columns"]
    where: dict[str, int] | None = None
    out: dict[pd.Timestamp, float] = {}
    for line in text.splitlines():
        if line.startswith("#"):
            names = line.lstrip("#").replace(",", " ").split()
            hit = {k: next((names.index(c) for c in v if c in names), None) for k, v in cols.items()}
            if all(v is not None for v in hit.values()):
                where = hit  # type: ignore[assignment]
            continue
        parts = line.replace(",", " ").split()
        if not parts:
            continue
        if where is None:
            raise KmaError("Response has no recognisable header row; check 'columns' in config/kma.json")
        if len(parts) <= max(where.values()):
            raise KmaError("Response row is shorter than its header")
        if parts[where["station"]] != str(cfg["station"]):
            continue
        when = pd.to_datetime(parts[where["time"]][:10], format="%Y%m%d%H")
        value = float(parts[where["rain"]])
        out[when] = float("nan") if value <= cfg["missingAtOrBelow"] else value
    return out


def fetch_hour(when: datetime, key: str, cfg: dict[str, Any], session: requests.Session) -> dict[pd.Timestamp, float]:
    params = {**cfg["extraParams"], cfg["timeParam"]: when.strftime("%Y%m%d%H00"), cfg["stationParam"]: cfg["station"],
              cfg["keyParam"]: key}
    try:
        res = session.get(cfg["baseUrl"], params=params, timeout=30)
    except requests.RequestException as e:
        raise KmaError(str(e).replace(key, "***")) from None
    if res.status_code != 200:
        raise KmaError(f"HTTP {res.status_code} for {when:%Y-%m-%d %H}:00")
    return parse(res.content.decode("euc-kr", errors="replace"), cfg)


def merge(old: pd.Series, new: dict[pd.Timestamp, float]) -> pd.Series:
    """Add new hours on a complete hourly index; a missing report never replaces a stored value."""
    s = old.copy()
    for t, v in new.items():
        if pd.notna(v) or t not in s.index:
            s.loc[t] = v
    return s.sort_index().asfreq("h") if len(s) else s


def load_hourly(path: Path) -> pd.Series:
    if not path.exists():
        return pd.Series(dtype="float64", index=pd.DatetimeIndex([], name="time"), name="mm")
    df = pd.read_csv(path, parse_dates=["time"])
    if df["time"].duplicated().any():
        raise ValueError(f"{path.name}: duplicated timestamps")
    return df.set_index("time")["mm"].astype("float64").sort_index().asfreq("h")


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--out", type=Path, default=Path("data_private/source/rain_hourly.csv"))
    ap.add_argument("--hours", type=int, default=72, help="re-request this many recent hours to fill late reports")
    args = ap.parse_args(argv)
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
    key = os.environ.get("KMA_API_KEY")
    if not key:
        raise SystemExit("KMA_API_KEY is not set; rainfall update is disabled.")
    cfg = config.load("kma")
    now = datetime.now(ZoneInfo(cfg["timezone"])).replace(minute=0, second=0, microsecond=0, tzinfo=None)
    old = load_hourly(args.out)
    wanted = [now - timedelta(hours=h) for h in range(args.hours, 0, -1)]
    todo = [t for t in wanted if t not in old.index or pd.isna(old.get(pd.Timestamp(t)))]
    got: dict[pd.Timestamp, float] = {}
    failed = 0
    with requests.Session() as session:
        for t in todo:
            try:
                got |= fetch_hour(t, key, cfg, session)
            except KmaError as e:
                failed += 1
                log.warning("%s", e)
    if todo and failed == len(todo):
        log.error("All %d requests failed; the existing file was left unchanged", failed)
        return 1
    merged = merge(old, got)
    args.out.parent.mkdir(parents=True, exist_ok=True)
    tmp = args.out.with_suffix(".tmp")
    merged.rename("mm").rename_axis("time").to_csv(tmp, date_format="%Y-%m-%d %H:%M")
    tmp.replace(args.out)
    log.info("%d hours stored, %d requested, %d failed", len(merged), len(todo), failed)
    return 0


if __name__ == "__main__":
    sys.exit(main())
