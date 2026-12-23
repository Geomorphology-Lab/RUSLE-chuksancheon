"""RUSLE factors and statistics. A = R * K * LS * C * P (potential loss, not observed sediment yield)."""

from __future__ import annotations

from typing import Any

import numpy as np

from pipeline.common.config import MethodNotVerified, require_method
from pipeline.common.grid import common_valid_mask


def soil_loss(r: float, k: np.ndarray, ls: np.ndarray, c: np.ndarray, p: float | np.ndarray = 1.0) -> np.ndarray:
    if not np.isfinite(r) or r < 0:
        raise ValueError(f"R must be a non-negative number, got {r}")
    mask = common_valid_mask(k, ls, c)
    a = r * k * ls * c * p
    return np.where(mask, a, np.nan)


def c_factor(ndvi: np.ndarray, methods: dict[str, Any] | None = None) -> np.ndarray:
    """C from NDVI using only the equation confirmed in config/methods.json."""
    m = require_method("c_factor", methods)
    if m["formula"] == "exp_ndvi":
        q = m["parameters"]
        with np.errstate(divide="ignore", invalid="ignore"):
            c = np.exp(-q["alpha"] * ndvi / (q["beta"] - ndvi))
        c = np.where(ndvi >= q["beta"], 0.0, c)
        return np.where(np.isfinite(ndvi), np.clip(c, q.get("min", 0.0), q.get("max", 1.0)), np.nan)
    raise MethodNotVerified(f"C formula '{m['formula']}' has no implementation; add it to pipeline/rusle/rusle.py")


def corrected_dnbr(raw: np.ndarray, offset: float | None, methods: dict[str, Any] | None = None) -> np.ndarray:
    op = require_method("dnbr_offset_operation", methods)["operation"]
    if offset is None:
        raise MethodNotVerified("qaqc.dnbr.offset is not set in the study configuration")
    if op == "subtract":
        return raw - offset
    if op == "add":
        return raw + offset
    raise MethodNotVerified(f"Unknown dNBR offset operation '{op}'")


def classify_severity(dnbr: np.ndarray, classes: list[dict[str, Any]]) -> np.ndarray:
    """FIREMON classes, lower bound inclusive. NaN stays NaN."""
    out = np.full(dnbr.shape, np.nan)
    for c in classes:
        lo = -np.inf if c["min"] is None else c["min"]
        hi = np.inf if c["max"] is None else c["max"]
        out[(dnbr >= lo) & (dnbr < hi)] = c["id"]
    return out


def describe(values: np.ndarray, pixel_area_ha: float | None = None) -> dict[str, float | int | None]:
    v = values[np.isfinite(values)]
    if not v.size:
        return {"n": 0, "mean": None, "median": None, "sd": None, "min": None, "max": None, "p90": None, "p95": None}
    p50, p90, p95 = np.percentile(v, [50, 90, 95])
    out: dict[str, float | int | None] = {
        "n": int(v.size), "mean": float(v.mean()), "median": float(p50), "sd": float(v.std(ddof=1)) if v.size > 1 else None,
        "min": float(v.min()), "max": float(v.max()), "p90": float(p90), "p95": float(p95),
    }
    if pixel_area_ha is not None:
        out["areaHa"] = float(v.size * pixel_area_ha)
        out["totalLoss"] = float(v.sum() * pixel_area_ha)
    return out
