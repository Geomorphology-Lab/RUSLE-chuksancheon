"""QA/QC for source rasters: CRS, transform, extent, shape, nodata, pixel count, unit and range."""

from __future__ import annotations

import re
from pathlib import Path
from typing import Any

import numpy as np
import rasterio

from pipeline.common import config
from pipeline.common.grid import Grid

#: Names that must never be accepted for a role, whatever the file contains.
FORBIDDEN_NAME = {
    "k_factor": (re.compile(r"cover(age)?|valid|mask|count", re.IGNORECASE), "looks like a K coverage/mask raster, not the K factor"),
}


def check_raster(path: Path, role: str, grid: Grid | None, *, basin: np.ndarray | None = None,
                 qa: dict[str, Any] | None = None, unit: str | None = None, categorical: bool = False) -> dict[str, Any]:
    qa = qa or config.load("qaqc")
    errors: list[str] = []
    warnings: list[str] = []
    with rasterio.open(path) as ds:
        found = Grid.from_dataset(ds)
        raw = ds.read(1).astype("float64")
        nodata = ds.nodata
        tag_unit = ds.tags().get("unit") or (ds.units[0] if ds.units and ds.units[0] else None)
        band_tag = ds.tags().get("nir_band")

    if found.crs != qa["crs"]:
        errors.append(f"CRS is {found.crs or 'missing'}, expected {qa['crs']}")
    if abs(found.transform[0]) != qa["resolutionM"] or abs(found.transform[4]) != qa["resolutionM"]:
        errors.append(f"pixel size is {found.transform[0]} x {abs(found.transform[4])}, expected {qa['resolutionM']} m")
    if grid is not None:
        errors += [f"grid alignment: {d}" for d in grid.differences(found)]

    if nodata is None and not np.isnan(raw).any():
        errors.append("NoData is not declared")
    if nodata == 0 and not categorical:
        errors.append("NoData is declared as 0, which cannot be told apart from a measured zero")
    data = raw.copy()
    if nodata is not None and not np.isnan(nodata):
        data[raw == nodata] = np.nan

    inside = basin if basin is not None and basin.shape == data.shape else np.ones(data.shape, bool)
    values = data[inside & np.isfinite(data)]
    basin_px = int(inside.sum())
    lo, hi = (float(values.min()), float(values.max())) if values.size else (None, None)
    if not values.size:
        errors.append("no valid pixels")

    rng = qa["plausibleRange"].get(role)
    if values.size and rng and (lo < rng[0] - 1e-6 or hi > rng[1] + 1e-6):
        errors.append(f"values {lo:.4g}..{hi:.4g} fall outside the plausible range {rng[0]}..{rng[1]}")
    if (rule := FORBIDDEN_NAME.get(role)) and rule[0].search(path.stem):
        errors.append(f"file name '{path.name}' {rule[1]}")
    if role == "k_factor" and values.size and np.unique(values).size <= 2 and set(np.unique(values)) <= {0.0, 1.0}:
        errors.append("values are only 0/1: this is a coverage mask, not the K factor")
    if not categorical and values.size and role not in {"p_factor", "aspect", "flow_acc", "dist_stream", "hillshade", "ls_factor"}:
        zero_share = float((values == 0).mean())
        if zero_share > 0.05:
            warnings.append(f"{zero_share:.0%} of basin pixels are exactly 0; check that NoData was not written as 0")
    if role in {"ndvi", "ndmi", "nbr"} and not band_tag:
        warnings.append("no 'nir_band' tag, so B8/B8A use cannot be confirmed from the file")
    if unit and unit != "–" and not tag_unit:
        warnings.append("unit is not recorded in the file")

    return {
        "role": role, "file": path.name, "status": "fail" if errors else "warn" if warnings else "pass",
        "crs": found.crs, "transform": list(found.transform), "extent": list(found.bounds),
        "shape": list(found.shape), "nodata": None if nodata is None or np.isnan(nodata) else nodata,
        "validPixels": int(values.size), "basinPixels": basin_px,
        "coveragePct": round(100 * values.size / basin_px, 2) if basin_px else None,
        "min": lo, "max": hi, "unit": tag_unit, "nirBand": band_tag, "errors": errors, "warnings": warnings,
    }


def check_basin_sums(name: str, arrays: dict[str, np.ndarray]) -> list[str]:
    """Report comparisons whose inputs do not share the same valid pixels."""
    counts = {k: int(np.isfinite(v).sum()) for k, v in arrays.items()}
    masks = [np.isfinite(v) for v in arrays.values()]
    if all((m == masks[0]).all() for m in masks):
        return []
    return [f"{name}: inputs have different valid areas {counts}; compare on the common mask only"]
