"""Rainfall erosivity from 1-minute rainfall: R is the sum of E x I30 over the erosive events in a window.

The dry gap between events, the thresholds of an erosive event, the energy equation and the window
come from the configuration (methods.r_factor.parameters). Hourly totals cannot give I30, so they
are never used here.
"""

from __future__ import annotations

from typing import Any

import numpy as np
import pandas as pd

from pipeline.common.config import MethodNotVerified, require_method


def _peak(x: np.ndarray, k: int) -> float:
    if x.size < k:
        return float(x.sum())
    cs = np.r_[0.0, np.cumsum(x)]
    return float((cs[k:] - cs[:-k]).max())


def compute_events(minute_mm: pd.Series, methods: dict[str, Any] | None = None) -> pd.DataFrame:
    """Event table from interval-start 1-minute rainfall. Missing minutes are counted, not filled."""
    m = require_method("r_factor", methods)
    if m["algorithm"] != "EI30_window":
        raise MethodNotVerified(f"R algorithm '{m['algorithm']}' has no implementation")
    q = m["parameters"]
    s = minute_mm.sort_index()
    if s.index.duplicated().any():
        raise ValueError("duplicated minutes")
    s = s.asfreq("min")
    rain, gap = s.to_numpy(dtype=float), q["eventGapMinutes"]
    wet = np.flatnonzero(np.nan_to_num(rain) > 0)
    rows = []
    for w in np.split(wet, np.flatnonzero(np.diff(wet) >= gap) + 1) if wet.size else []:
        a, b = int(w[0]), int(w[-1])
        x = np.nan_to_num(rain[a:b + 1])
        total, i30 = float(x.sum()), 2 * _peak(x, 30)
        energy = float((q["energyMax"] * (1 - q["energyA"] * np.exp(-q["energyB"] * x * 60)) * x).sum())
        missing = int(np.isnan(rain[max(0, a - gap):b + gap + 1]).sum())
        rows.append({"start": s.index[a], "end": s.index[b] + pd.Timedelta(minutes=1), "totalMm": total, "i30": i30, "erosivity": energy * i30,
                     "erosive": total >= q["minimumEventMm"] or _peak(x, 15) >= q["minimum15MinMm"], "complete": missing == 0})
    return pd.DataFrame(rows, columns=["start", "end", "totalMm", "i30", "erosivity", "erosive", "complete"])


def r_before(events: pd.DataFrame, day: str | pd.Timestamp, window_days: int) -> float:
    """EI30 sum of erosive events completely inside the window that ends at 00:00 on `day`."""
    end = pd.Timestamp(day)
    inside = (events["start"] >= end - pd.Timedelta(days=window_days)) & (events["end"] < end)
    return float(events.loc[inside & events["erosive"], "erosivity"].sum())


def rolling_12_month(monthly_r: pd.Series) -> pd.Series:
    """Sum of 12 consecutive monthly R values. A missing month makes the sum missing."""
    full = monthly_r.asfreq("MS")
    return full.rolling(12, min_periods=12).sum()
