"""Spectral indices with explicit bands.

B8 (10 m, 842 nm) and B8A (20 m, 865 nm) are different bands. The caller must name the band that
was read, and it must be the one confirmed in config/methods.json; there is no fallback.
"""

from __future__ import annotations

from typing import Any

import numpy as np

from pipeline.common.config import require_method
from pipeline.common.grid import common_valid_mask

SECOND_BAND = {"ndvi": "B4", "ndmi": "B11", "nbr": "B12"}


def normalized_difference(a: np.ndarray, b: np.ndarray) -> np.ndarray:
    mask = common_valid_mask(a, b)
    total = a + b
    with np.errstate(divide="ignore", invalid="ignore"):
        out = (a - b) / total
    return np.where(mask & (total != 0), out, np.nan)


def compute_index(index: str, bands: dict[str, np.ndarray], methods: dict[str, Any] | None = None) -> tuple[np.ndarray, str]:
    """Return the index and the NIR band used."""
    nir = require_method("nir_band", methods)[index]
    if nir not in {"B8", "B8A"}:
        raise ValueError(f"nir_band.{index} must be B8 or B8A, got {nir!r}")
    if nir not in bands:
        raise KeyError(f"{index} requires {nir}, but only {sorted(bands)} were supplied. Do not substitute another NIR band.")
    return normalized_difference(bands[nir], bands[SECOND_BAND[index]]), nir


def valid_mask(scl: np.ndarray, cs_cdf: np.ndarray, scl_classes: list[int], minimum: float) -> np.ndarray:
    """SCL class accepted AND Cloud Score+ cs_cdf at or above the threshold. Missing inputs are invalid."""
    return np.isin(scl, scl_classes) & np.isfinite(cs_cdf) & (cs_cdf >= minimum)


def coverage_pct(valid: np.ndarray, basin: np.ndarray) -> float:
    n = int(basin.sum())
    if n == 0:
        raise ValueError("basin mask is empty")
    return 100.0 * float((valid & basin).sum()) / n
