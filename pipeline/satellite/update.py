"""Find and process new Sentinel-2 observations with Google Earth Engine.

Requires EE_SERVICE_ACCOUNT_KEY (service-account JSON) and EE_PROJECT in the environment.
Exit codes: 0 new data written, 10 nothing new, 1 failure. Never touches public/ data.
"""

from __future__ import annotations

import argparse
import io
import json
import logging
import os
import sys
from datetime import UTC, date, datetime, timedelta
from pathlib import Path

import numpy as np
import requests

from pipeline.common import config
from pipeline.common.grid import Grid, write_raster
from pipeline.export.build_web_data import load_basin
from pipeline.satellite.indices import compute_index, coverage_pct, valid_mask

log = logging.getLogger("satellite")
S2 = "COPERNICUS/S2_SR_HARMONIZED"
BANDS = ["B2", "B3", "B4", "B8", "B8A", "B11", "B12", "SCL"]
NOTHING_NEW = 10


def initialise():
    import ee

    key, project = os.environ.get("EE_SERVICE_ACCOUNT_KEY"), os.environ.get("EE_PROJECT")
    if not key or not project:
        raise SystemExit("EE_SERVICE_ACCOUNT_KEY and EE_PROJECT are not set; satellite update is disabled.")
    ee.Initialize(ee.ServiceAccountCredentials(json.loads(key)["client_email"], key_data=key), project=project)
    return ee


def find_dates(ee, region, start: date, end: date) -> dict[str, list[str]]:
    """Acquisition dates (UTC) for which both the L2A granule and its Cloud Score+ image exist."""
    cs = config.load("qaqc")["cloudScorePlus"]
    s2 = ee.ImageCollection(S2).filterBounds(region).filterDate(start.isoformat(), (end + timedelta(days=1)).isoformat())
    scores = ee.ImageCollection(cs["collection"]).filterBounds(region).filterDate(
        start.isoformat(), (end + timedelta(days=1)).isoformat())
    s2_ids = s2.aggregate_array("system:index").getInfo()
    ready = set(scores.aggregate_array("system:index").getInfo())
    out: dict[str, list[str]] = {}
    for i in s2_ids:
        if i in ready:
            out.setdefault(f"{i[:4]}-{i[4:6]}-{i[6:8]}", []).append(i)
        else:
            log.info("Cloud Score+ not ready for %s; it will be retried next run", i)
    return out


def download(ee, ids: list[str], grid: Grid) -> dict[str, np.ndarray]:
    """Bands on the analysis grid, with Earth Engine's default resampling."""
    cs = config.load("qaqc")["cloudScorePlus"]
    out: dict[str, np.ndarray] = {}
    proj = {"crs": grid.crs, "crsTransform": list(grid.transform)}
    images = [ee.Image(f"{S2}/{i}").addBands(ee.Image(f"{cs['collection']}/{i}").select(cs["band"])) for i in ids]
    for band in [*BANDS, cs["band"]]:
        parts = [im.select(band).toFloat() for im in images]
        image = ee.ImageCollection(parts).mosaic().unmask(-9999)
        url = image.getDownloadURL({**proj, "dimensions": [grid.width, grid.height], "format": "NPY"})
        res = requests.get(url, timeout=180)
        res.raise_for_status()
        arr = np.load(io.BytesIO(res.content), allow_pickle=False)
        arr = arr[arr.dtype.names[0]].astype("float64") if arr.dtype.names else arr.astype("float64")
        if arr.shape != grid.shape:
            raise ValueError(f"{band}: received {arr.shape}, expected {grid.shape}")
        arr[arr == -9999] = np.nan
        out[band] = arr
    return out


def process(day: str, bands: dict[str, np.ndarray], grid: Grid, basin: np.ndarray, out: Path) -> float:
    """Write index rasters for one date and return its valid basin coverage."""
    qa = config.load("qaqc")
    ok = valid_mask(bands["SCL"], bands[qa["cloudScorePlus"]["band"]], qa["sclValidClasses"], qa["cloudScorePlus"]["minimum"])
    ok &= np.logical_and.reduce([np.isfinite(bands[b]) for b in BANDS])
    pct = coverage_pct(ok, basin)
    if pct < qa["minimumValidBasinCoveragePct"]:
        log.warning("%s rejected: %.1f%% valid coverage", day, pct)
        return pct
    for index in ("ndvi", "ndmi", "nbr"):
        data, nir = compute_index(index, bands)
        write_raster(out / index / f"{index}_{day}.tif", np.where(ok & basin, data, np.nan), grid,
                     tags={"nir_band": nir, "source": S2, "date": day})
    write_raster(out / "valid_mask" / f"valid_mask_{day}.tif", np.where(basin, ok.astype(float), np.nan), grid,
                 nodata=255, dtype="uint8")
    return pct


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--source", type=Path, default=Path("data_private/source"), help="folder containing catalog.json")
    ap.add_argument("--lookback-days", type=int, default=120)
    ap.add_argument("--dry-run", action="store_true", help="list new dates without downloading")
    args = ap.parse_args(argv)
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")

    config.require_method("nir_band")
    ee = initialise()
    catalog_path = args.source / "catalog.json"
    catalog = json.loads(catalog_path.read_text(encoding="utf-8"))
    grid, basin = load_basin(args.source, catalog)
    state_path = args.source / "satellite_state.json"
    state = json.loads(state_path.read_text()) if state_path.exists() else {"processed": {}}

    x0, y0, x1, y1 = grid.bounds
    region = ee.Geometry.Rectangle([x0, y0, x1, y1], proj=grid.crs, geodesic=False)
    today = datetime.now(UTC).date()
    archived = sorted(catalog.get("dated", {}).get("ndvi", {}))
    # The archive is fixed: only dates after its last observation are processed here.
    archive_end = date.fromisoformat(catalog.get("archiveEnd") or (archived[-1] if archived else "2019-01-01"))
    start = max(archive_end + timedelta(days=1), today - timedelta(days=args.lookback_days))
    found = find_dates(ee, region, start, today)
    known = set(state["processed"]) | set(archived)
    fresh = sorted(set(found) - known)
    log.info("%d acquisition dates, %d new: %s", len(found), len(fresh), ", ".join(fresh) or "-")
    if args.dry_run or not fresh:
        return NOTHING_NEW

    accepted = 0
    minimum = config.load("qaqc")["minimumValidBasinCoveragePct"]
    for day in fresh:
        pct = process(day, download(ee, found[day], grid), grid, basin, args.source / "dated")
        state["processed"][day] = {"coveragePct": round(pct, 2), "accepted": pct >= minimum}
        if pct >= minimum:
            accepted += 1
            for role in ("ndvi", "ndmi", "nbr", "valid_mask"):
                catalog.setdefault("dated", {}).setdefault(role, {})[day] = f"dated/{role}/{role}_{day}.tif"
    config.write_json(catalog_path, catalog, compact=False)
    config.write_json(state_path, state, compact=False)
    return 0 if accepted else NOTHING_NEW


if __name__ == "__main__":
    sys.exit(main())
