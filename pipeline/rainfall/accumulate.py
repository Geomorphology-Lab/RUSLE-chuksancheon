"""Rainfall accumulation. A window containing a missing hour is missing, not under-counted."""

from __future__ import annotations

import pandas as pd


def rolling_sum(hourly: pd.Series, hours: int) -> pd.Series:
    return hourly.asfreq("h").rolling(hours, min_periods=hours).sum()


def totals(hourly: pd.Series, freq: str) -> pd.DataFrame:
    """Totals of the reported hours plus the share of hours reported (freq: 'D', 'MS' or 'YS')."""
    s = hourly.asfreq("h")
    g = s.resample(freq)
    starts = g.sum().index
    ends = starts + pd.tseries.frequencies.to_offset(freq)
    hours = [(b - a) / pd.Timedelta(hours=1) for a, b in zip(starts, ends, strict=True)]
    return pd.DataFrame({"mm": g.sum(min_count=1), "completenessPct": 100 * g.count() / hours}, index=starts)
