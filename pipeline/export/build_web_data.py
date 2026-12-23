"""Convert a source catalog (GeoTIFF + tables) into the web data package read by the frontend.

    python -m pipeline.export.build_web_data --source data_private --out work/staging
    python -m pipeline.export.build_web_data --empty --out public/data/production

Every raster is checked first; one failure aborts the export. Grids are written as gzip-compressed
numeric arrays, so the browser colours and analyses measured values, never RGB pixels.
"""

from __future__ import annotations

import argparse
import gzip
import json
import logging
import shutil
import sys
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

import geopandas as gpd
import numpy as np
import pandas as pd
import rasterio
import rasterio.features

from pipeline.common import config
from pipeline.common.grid import Grid, common_valid_mask, read_raster
from pipeline.rusle.r_factor import rolling_12_month
from pipeline.rusle.rusle import c_factor, classify_severity, corrected_dnbr, soil_loss
from pipeline.validation.raster_checks import check_basin_sums, check_raster

log = logging.getLogger("export")
INDICES = ("ndvi", "ndmi", "nbr")
INT16_NODATA = -32768
CATEGORICAL = {"cloud_mask", "valid_mask", "burn_severity", "burned_area", "forest_type", "land_cover", "soil_map"}
FLOAT_LAYERS = {"flow_acc", "k_factor", "ls_factor", "c_factor"}
SCALE = {"dem": 0.05, "tpi": 0.01, "slope": 0.01, "aspect": 0.02, "solar": 0.1, "dist_stream": 0.1, "hillshade": 0.01}


class ExportError(RuntimeError):
    pass


def load_basin(source: Path, catalog: dict[str, Any]) -> tuple[Grid, np.ndarray]:
    """Reference grid (from the DEM) and basin mask (pixel centres inside the boundary)."""
    _, grid = read_raster(source / catalog["static"]["dem"])
    boundary = gpd.read_file(source / catalog["boundary"]).to_crs(grid.crs)
    basin = rasterio.features.geometry_mask(boundary.geometry, grid.shape, grid.affine, invert=True)
    if not basin.any():
        raise ExportError("The boundary does not overlap the reference grid")
    return grid, basin


def _round(x: Any, n: int = 4) -> float | None:
    return None if x is None or not np.isfinite(x) else round(float(x), n)


class Exporter:
    def __init__(self, source: Path, out: Path):
        self.src, self.out = source, out
        self.cat = json.loads((source / "catalog.json").read_text(encoding="utf-8"))
        self.mode = self.cat["mode"]
        if self.mode not in {"demo", "production"}:
            raise ExportError("catalog.mode must be 'demo' or 'production'")
        self.demo = self.mode == "demo"
        # Demo builds use the synthetic settings only, never the private study configuration.
        self.profile = "demo" if self.demo else "study"
        self.qa, self.rusle = config.load("qaqc", self.profile), config.load("rusle", self.profile)
        self.project, self.pub = config.load("project"), config.load("publication")
        self.registry = config.load("layers")
        self.methods = config.load("methods", self.profile)
        # Study parameters are used in the calculation but written to a public build only when that is approved.
        self.show_parameters = self.demo or self.pub["methodParameters"]
        self.show_fixed_r = self.demo or self.pub["fixedR"]
        self.reports: list[dict[str, Any]] = []
        self.notes: list[str] = []
        self.assets: dict[str, dict[str, Any]] = {}
        self.static: dict[str, np.ndarray] = {}
        self.dated: dict[str, dict[str, np.ndarray]] = {}
        self.unavailable: dict[str, str] = {}
        self.grid, self.basin = load_basin(source, self.cat)

    # -- reading -----------------------------------------------------------------------------
    def read(self, role: str, rel: str, label: str) -> np.ndarray:
        layer = next((x for x in self.registry["layers"] if x["id"] == role), {})
        rep = check_raster(self.src / rel, role, self.grid, basin=self.basin, qa=self.qa, unit=layer.get("unit"),
                           categorical=role in CATEGORICAL)
        rep["key"] = label
        self.reports.append(rep)
        if rep["errors"]:
            raise ExportError(f"{rel}: " + "; ".join(rep["errors"]))
        data, _ = read_raster(self.src / rel, self.grid)
        return np.where(self.basin, data, np.nan)

    def gate(self, layer: str, fn):
        try:
            return fn()
        except config.MethodNotVerified as e:
            self.unavailable[layer] = str(e)
            log.warning("%s skipped: %s", layer, e)
            return None

    # -- writing -----------------------------------------------------------------------------
    def put(self, role: str, key: str, data: np.ndarray) -> None:
        cat = role in CATEGORICAL
        dtype = "uint8" if cat else "float32" if role in FLOAT_LAYERS else "int16"
        scale = 1 if dtype != "int16" else SCALE.get(role, 0.0001)
        ok = np.isfinite(data)
        if dtype == "uint8":
            arr, nodata = np.where(ok, data, 255).astype("u1"), 255
        elif dtype == "float32":
            arr, nodata = np.where(ok, data, np.nan).astype("<f4"), None
        else:
            q = np.round(np.where(ok, data, 0) / scale)
            if np.abs(q).max() > 32767:
                raise ExportError(f"{role}: values do not fit int16 at scale {scale}")
            arr, nodata = np.where(ok, q, INT16_NODATA).astype("<i2"), INT16_NODATA
        rel = f"layers/{role}/{key}.grid"
        path = self.out / rel
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(gzip.compress(arr.tobytes(), 9, mtime=0))
        a = self.assets.setdefault(role, {"dtype": dtype, "scale": scale, "nodata": nodata, "files": {}, "range": None})
        a["files"][key] = rel
        if ok.any() and not cat:
            lo, hi = float(np.nanmin(data)), float(np.nanmax(data))
            old = a["range"] or [lo, hi]
            a["range"] = [_round(min(lo, old[0])), _round(max(hi, old[1]))]

    def image(self, role: str, key: str, rel: str) -> None:
        with rasterio.open(self.src / rel) as ds:
            if diff := self.grid.differences(Grid.from_dataset(ds)):
                raise ExportError(f"{rel}: " + "; ".join(diff))
            if ds.dtypes[0] != "uint8" or ds.count < 3:
                raise ExportError(f"{rel}: display images must be 3-band uint8")
            rgb = ds.read([1, 2, 3])
        out = self.out / f"layers/{role}/{key}.png"
        out.parent.mkdir(parents=True, exist_ok=True)
        rgba = np.concatenate([rgb, (self.basin[None] * 255).astype("uint8")])
        with rasterio.open(out, "w", driver="PNG", height=self.grid.height, width=self.grid.width, count=4, dtype="uint8") as ds:
            ds.write(rgba)
        out.with_suffix(".png.aux.xml").unlink(missing_ok=True)
        a = self.assets.setdefault(role, {"dtype": "image", "files": {}})
        a["files"][key] = f"layers/{role}/{key}.png"

    def json(self, rel: str, data: Any) -> str:
        config.write_json(self.out / rel, data)
        return rel

    # -- steps -------------------------------------------------------------------------------
    def run(self) -> dict[str, Any]:
        refs = self.project["referenceDates"]
        for role, rel in self.cat["static"].items():
            self.static[role] = self.read(role, rel, "static")
        for role, files in self.cat.get("dated", {}).items():
            self.dated[role] = {d: self.read(role, rel, d) for d, rel in sorted(files.items())}
        baseline = {i: {m: self.read(i, rel, f"baseline-{m}") for m, rel in sorted(files.items())}
                    for i, files in self.cat.get("baseline", {}).items()}

        dates = sorted(self.dated.get("ndvi", {}))
        n = int(self.basin.sum())
        coverage = {d: round(100 * float(common_valid_mask(*(self.dated[i][d] for i in INDICES if d in self.dated.get(i, {}))).sum()) / n, 2)
                    for d in dates}
        minimum = self.qa["minimumValidBasinCoveragePct"]
        valid = [d for d in dates if coverage[d] >= minimum]
        latest = valid[-1] if valid else None
        conditions = {**refs, "LATEST": latest}

        self.severity(refs)
        if "c_factor" not in self.dated and dates:
            c = self.gate("c_factor", lambda: {d: c_factor(self.dated["ndvi"][d], self.methods) for d in dates})
            if c:
                self.dated["c_factor"] = c
        self.deficit(dates, baseline)

        for role, data in self.static.items():
            self.put(role, "static", data)
        for role, by_date in self.dated.items():
            for d, data in by_date.items():
                self.put(role, d, data)
        for index, by_month in baseline.items():
            for m, data in by_month.items():
                self.put(f"{index}_baseline", m, data)
        for role, files in self.cat.get("imagery", {}).items():
            for d, rel in files.items():
                self.image(role, d, rel)
        self.geotiffs()

        r = json.loads((self.src / self.cat["rFactor"]).read_text(encoding="utf-8")) if self.cat.get("rFactor") else None
        fixed = config.load("fixed_r", self.profile if self.show_fixed_r else "public")
        series = self.series(dates, coverage, r, fixed)
        if len(dates) > 1:
            self.notes += check_basin_sums("Index rasters by date", self.dated["ndvi"])

        resources = {
            "boundary": self.vector("boundary"), "streams": self.vector("streams"),
            "indices": self.json("timeseries/indices.json", {"observations": series, "climatology": self.climatology(baseline)}),
            "rain": self.rain(), "events": self.events(),
            "rFactor": self.json("timeseries/r_factor.json", self.r_factor(r, fixed, conditions)),
            "groups": self.json("statistics/groups.json", self.groups(dates, baseline)),
            "sites": self.sites(dates, baseline, r), "survey": self.survey(),
            "qa": self.json("metadata/qa_report.json", {"reports": self.reports, "notes": self.notes}),
            "provenance": self.json("metadata/provenance.json", {
                "mode": self.mode, "notes": self.cat.get("notes", []), "methods": self.methods if self.show_parameters else config.load("methods", "public"),
                "dnbrOffset": self.qa["dnbr"]["reportedOffset"] if self.show_parameters else None,
                "baselineMinimumYears": self.qa["baseline"]["minimumYears"] if self.show_parameters else None,
                "inputs": sorted({r["file"] for r in self.reports})}),
        }
        manifest = {
            "schemaVersion": 1, "mode": self.mode, "status": "ready", "title": self.cat["title"],
            "generatedAt": self.cat.get("generatedAt") or datetime.now(UTC).isoformat(timespec="seconds"),
            "grid": {"crs": self.grid.crs, "transform": list(self.grid.transform), "width": self.grid.width,
                     "height": self.grid.height, "corners": self.grid.corners_lonlat(), "basinPixels": n,
                     "basinAreaKm2": round(n * self.grid.pixel_area_ha / 100, 3)},
            "conditions": conditions, "latestValid": latest,
            "dates": [{"date": d, "coveragePct": coverage[d], "valid": coverage[d] >= minimum} for d in dates],
            "groups": self.registry["groups"], "layers": self.layers(), "resources": resources,
        }
        config.write_json(self.out / "manifest.json", manifest)
        return manifest

    def severity(self, refs: dict[str, str]) -> None:
        """Severity comes from the fixed PRE/POST pair only."""
        nbr = self.dated.get("nbr", {})
        if refs["PRE"] not in nbr or refs["POST"] not in nbr:
            for k in ("dnbr_raw", "dnbr_corrected", "burn_severity", "burned_area"):
                if k not in self.static:
                    self.unavailable[k] = "NBR for PRE and POST is not in the catalog"
            return
        raw = self.static.setdefault("dnbr_raw", nbr[refs["PRE"]] - nbr[refs["POST"]])
        if "dnbr_corrected" not in self.static:
            out = self.gate("dnbr_corrected", lambda: corrected_dnbr(raw, self.qa["dnbr"]["offset"], self.methods))
            if out is None:
                self.unavailable["burn_severity"] = self.unavailable["burned_area"] = self.unavailable["dnbr_corrected"]
                return
            self.static["dnbr_corrected"] = out
        sev = self.static.setdefault("burn_severity", classify_severity(self.static["dnbr_corrected"], self.qa["firemon"]["classes"]))
        burned = np.isin(sev, self.qa["firemon"]["burnedClassIds"]).astype(float)
        self.static.setdefault("burned_area", np.where(np.isfinite(sev), burned, np.nan))

    def deficit(self, dates: list[str], baseline: dict[str, dict[str, np.ndarray]]) -> None:
        if "cumulative_deficit" in self.dated or not baseline.get("ndvi"):
            return
        method = self.gate("cumulative_deficit", lambda: config.require_method("cumulative_deficit", self.methods))
        if not method:
            return
        if method["definition"] != "time_integral_of_negative_anomaly":
            raise ExportError(f"cumulative_deficit definition '{method['definition']}' has no implementation")
        post = self.project["referenceDates"]["POST"]
        usable = [d for d in dates if d >= post and d[5:7] in baseline["ndvi"]]
        total = np.where(self.basin, 0.0, np.nan)
        prev_v, prev_t = np.full(self.grid.shape, np.nan), np.full(self.grid.shape, np.nan)
        out = {}
        for d in usable:
            t = pd.Timestamp(d).toordinal()
            loss = np.maximum(0, baseline["ndvi"][d[5:7]] - self.dated["ndvi"][d])
            both = np.isfinite(loss) & np.isfinite(prev_v)
            # Trapezoid between consecutive valid observations of the same pixel.
            total[both] += ((loss + prev_v) / 2 * (t - prev_t) / 365.25)[both]
            seen = np.isfinite(loss)
            prev_v[seen], prev_t[seen] = loss[seen], t
            out[d] = np.where(seen, total, np.nan)
        self.dated["cumulative_deficit"] = out

    def r_at(self, r: dict[str, Any] | None, d: str) -> float | None:
        return (r or {}).get("byDate", {}).get(d)

    def series(self, dates, coverage, r, fixed) -> list[dict[str, Any]]:
        rows: dict[str, dict[str, Any]] = {}
        if self.cat.get("observations"):
            df = pd.read_csv(self.src / self.cat["observations"], dtype={"date": str})
            for rec in df.to_dict("records"):
                rows[rec["date"]] = {"date": rec["date"], "coverage": _round(rec["coverage"], 1), "source": "table",
                                     **{i: _round(rec.get(i)) for i in INDICES}}
        k, ls = self.static.get("k_factor"), self.static.get("ls_factor")
        p = self.rusle["p"]["default"]
        for d in dates:
            row = {"date": d, "coverage": coverage[d], "source": "raster"}
            for i in INDICES:
                row[i] = _round(np.nanmean(self.dated[i][d])) if d in self.dated.get(i, {}) else None
            c = self.dated.get("c_factor", {}).get(d)
            row["c"] = _round(np.nanmean(c)) if c is not None else None
            if c is not None and k is not None and ls is not None:
                rv = self.r_at(r, d)
                row["a"] = _round(np.nanmean(soil_loss(rv, k, ls, c, p)), 2) if rv is not None else None
                fv = (fixed or {}).get("value")
                row["aFixed"] = _round(np.nanmean(soil_loss(fv, k, ls, c, p)), 2) if fv is not None else None
            rows[d] = row
        return [rows[d] for d in sorted(rows)]

    def climatology(self, baseline) -> dict[str, Any] | None:
        if not self.cat.get("climatology"):
            if not baseline:
                return None
            # Only the pixelwise medians are archived, so the interannual spread stays empty.
            self.notes.append("Climatology is the basin mean of the pixelwise monthly medians; no interquartile range is available")
            blank: list[float | None] = [None] * 12
            med = lambda i: [_round(np.nanmean(baseline[i][f"{m:02d}"])) if f"{m:02d}" in baseline.get(i, {}) else None for m in range(1, 13)]
            return {i: {"p25": blank, "median": med(i), "p75": blank} for i in INDICES}
        df = pd.read_csv(self.src / self.cat["climatology"])
        out: dict[str, Any] = {}
        for i, g in df.groupby("index"):
            g = g.set_index("month").reindex(range(1, 13))
            out[str(i)] = {s: [_round(v) for v in g[s]] for s in ("p25", "median", "p75")}
        return out

    def vector(self, name: str) -> str | None:
        rel = self.cat.get(name)
        if not rel:
            return None
        gdf = gpd.read_file(self.src / rel).to_crs("EPSG:4326")
        keep = [c for c in ("order",) if c in gdf.columns]
        gdf = gdf[[*keep, "geometry"]]
        path = self.out / "boundaries" / f"{name}.geojson"
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(_geojson(gdf), encoding="utf-8")
        return f"boundaries/{name}.geojson"

    def rain(self) -> str | None:
        """Hourly rain stored sparsely: wet hours plus explicit missing periods."""
        if not self.cat.get("rainHourly"):
            return None
        s = pd.read_csv(self.src / self.cat["rainHourly"], parse_dates=["time"]).set_index("time")["mm"].asfreq("h")
        start = s.index[0]
        hours = ((s.index - start) / pd.Timedelta(hours=1)).astype(int).to_numpy()
        v = s.to_numpy()
        gap = np.flatnonzero(np.isnan(v))
        runs = np.split(gap, np.flatnonzero(np.diff(gap) > 1) + 1) if gap.size else []
        wet = np.flatnonzero(np.nan_to_num(v) > 0)
        return self.json("timeseries/rain_hourly.json", {
            "station": self.cat.get("station", self.project["weatherStation"]), "timezone": "Asia/Seoul", "start": start.strftime("%Y-%m-%dT%H:%M"),
            "hours": int(hours[-1]) + 1, "wet": [[int(hours[i]), round(float(v[i]), 1)] for i in wet],
            "missing": [[int(hours[g[0]]), int(hours[g[-1]]) + 1] for g in runs], "synthetic": self.demo})

    def events(self) -> str | None:
        if not self.cat.get("rainEvents"):
            return None
        df = pd.read_csv(self.src / self.cat["rainEvents"])
        recs = [{k: (None if pd.isna(v) else v) for k, v in rec.items()} for rec in df.to_dict("records")]
        return self.json("timeseries/rain_events.json", {"method": self.cat.get("rainEventsMethod") if self.show_parameters else None, "events": recs, "synthetic": self.demo})

    def r_factor(self, r, fixed, conditions) -> dict[str, Any]:
        out = {"fixed": fixed, "byDate": {}, "monthly": [], "conditions": {}, "method": None, "p": self.rusle["p"]["default"]}
        if not r:
            return out
        if not self.demo:
            config.require_method("r_factor")
        s = pd.Series({pd.Timestamp(k): v for k, v in r["monthly"].items()}, dtype="float64").sort_index()
        roll = rolling_12_month(s)
        out |= {"byDate": r["byDate"], "method": r["method"] if self.show_parameters else None,
                "monthly": [{"month": t.strftime("%Y-%m"), "r": _round(s.get(t), 1), "rolling12": _round(roll.get(t), 1)} for t in roll.index],
                "conditions": {k: {"date": d, "value": r["byDate"].get(d), "period": r["periods"].get(d) if self.show_parameters else None} for k, d in conditions.items() if d}}
        return out

    def group_defs(self) -> dict[str, dict[str, Any]]:
        classes = self.cat.get("classes", {})
        out: dict[str, dict[str, Any]] = {}
        if "burn_severity" in self.static:
            out["severity"] = {"title": {"en": "Burn severity", "ko": "산불 피해등급"}, "data": self.static["burn_severity"],
                               "classes": self.qa["firemon"]["classes"]}
        if "forest_type" in self.static:
            out["forest"] = {"title": {"en": "Forest type", "ko": "임상"}, "data": self.static["forest_type"], "classes": classes["forest_type"]}
        def bins(role, key, title, edges, names):
            if role not in self.static:
                return
            x = self.static[role]
            d = np.where(np.isfinite(x), np.digitize(np.nan_to_num(x), edges) + 1.0, np.nan)
            out[key] = {"title": title, "data": d, "classes": [{"id": i + 1, "en": e, "ko": k} for i, (e, k) in enumerate(names)]}
        bins("slope", "slope", {"en": "Slope", "ko": "경사"}, [5, 15, 25, 35],
             [("< 5°",) * 2, ("5–15°",) * 2, ("15–25°",) * 2, ("25–35°",) * 2, ("≥ 35°",) * 2])
        if "aspect" in self.static:
            x = self.static["aspect"]
            q = np.floor(((x + 45) % 360) / 90) + 1
            out["aspect"] = {"title": {"en": "Aspect", "ko": "사면향"}, "data": q, "classes": [
                {"id": i + 1, "en": e, "ko": k} for i, (e, k) in enumerate([("North", "북"), ("East", "동"), ("South", "남"), ("West", "서")])]}
        if "tpi" in self.static:
            sd = float(np.nanstd(self.static["tpi"]))
            bins("tpi", "tpi", {"en": "Topographic position", "ko": "지형 위치"}, [-sd, sd],
                 [("Valley (TPI < −1 SD)", "곡부 (TPI < −1 SD)"), ("Mid-slope", "사면"), ("Ridge (TPI ≥ 1 SD)", "능선 (TPI ≥ 1 SD)")])
        return out

    def groups(self, dates, baseline) -> dict[str, Any]:
        out = {}
        for key, g in self.group_defs().items():
            rows = []
            for c in g["classes"]:
                sel = g["data"] == c["id"]
                total = int(sel.sum())
                if total < 25:
                    continue
                vals: dict[str, list] = {}
                for i in INDICES:
                    vals[i], vals[f"{i}_anomaly"] = [], []
                    for d in dates:
                        x = self.dated.get(i, {}).get(d)
                        b = baseline.get(i, {}).get(d[5:7])
                        ok = sel & np.isfinite(x) if x is not None else np.zeros_like(sel)
                        enough = ok.sum() >= 0.5 * total
                        vals[i].append(_round(x[ok].mean()) if enough else None)
                        both = ok & np.isfinite(b) if b is not None else np.zeros_like(sel)
                        vals[f"{i}_anomaly"].append(_round((x - b)[both].mean()) if enough and both.any() else None)
                rows.append({**{k: c.get(k) for k in ("id", "en", "ko", "color")}, "pixels": total, "values": vals})
            out[key] = {"title": g["title"], "classes": rows}
        return {"dates": dates, "groupings": out, "minimumClassPixels": 25, "minimumClassCoveragePct": 50}

    def sites(self, dates, baseline, r) -> str | None:
        if not self.cat.get("sites"):
            return None
        gdf = gpd.read_file(self.src / self.cat["sites"]).to_crs(self.grid.crs)
        ll = gdf.to_crs("EPSG:4326")
        policy = "exact" if self.demo else self.pub["siteCoordinates"]
        out = []
        for (_, s), pt in zip(gdf.iterrows(), ll.geometry, strict=True):
            col, row = ~self.grid.affine @ (s.geometry.x, s.geometry.y)
            col, row = int(np.floor(col)), int(np.floor(row))
            if not (0 <= row < self.grid.height and 0 <= col < self.grid.width):
                raise ExportError(f"Site {s['id']} is outside the grid")
            at = lambda a, r=row, c=col: _round(a[r, c])
            rec: dict[str, Any] = {"id": s["id"], "inBasin": bool(self.basin[row, col])}
            if policy == "exact":
                rec |= {"easting": round(s.geometry.x, 1), "northing": round(s.geometry.y, 1), "lon": round(pt.x, 6), "lat": round(pt.y, 6)}
            elif policy == "generalized":
                m = self.pub["generalizeToMetres"]
                gx, gy = (np.floor(s.geometry.x / m) + 0.5) * m, (np.floor(s.geometry.y / m) + 0.5) * m
                p = gpd.GeoSeries.from_xy([gx], [gy], crs=self.grid.crs).to_crs("EPSG:4326").iloc[0]
                # Kept under a separate key so it can never be read as a surveyed position.
                rec["approximate"] = {"x": round(p.x, 4), "y": round(p.y, 4), "cellMetres": m}
            if policy != "exact" and not self.pub["siteValues"]:
                # Elevation, slope and index values of one cell can be matched against public rasters,
                # which would give away a position that is meant to be hidden.
                out.append(rec | {"attributes": {}, "series": {}, "baseline": {}})
                continue
            rec["attributes"] = {k: at(v) for k, v in self.static.items() if k not in {"hillshade", "burned_area"}}
            rec["series"] = {k: {d: at(v[d]) for d in dates if d in v} for k, v in self.dated.items() if k not in {"cloud_mask", "valid_mask"}}
            k, ls, p = self.static.get("k_factor"), self.static.get("ls_factor"), self.rusle["p"]["default"]
            if k is not None and ls is not None:
                rec["series"]["rusle_a"] = {d: _round(rv * k[row, col] * ls[row, col] * c[row, col] * p, 2)
                                            for d, c in self.dated.get("c_factor", {}).items() if (rv := self.r_at(r, d)) is not None}
            rec["baseline"] = {i: {m: at(b) for m, b in by.items()} for i, by in baseline.items()}
            micro = s.get("microbial")
            if micro is not None and (self.demo or self.pub["microbialData"]):
                rec["microbial"] = json.loads(micro) if isinstance(micro, str) else dict(micro)
            out.append(rec)
        return self.json("statistics/sites.json", {"coordinatePolicy": policy, "microbialPublished": self.demo or self.pub["microbialData"],
                                                   "sites": out, "synthetic": self.demo})

    def survey(self) -> str | None:
        if not self.cat.get("survey") or not (self.demo or self.pub["surveyRecords"]):
            return None
        recs = json.loads((self.src / self.cat["survey"]).read_text(encoding="utf-8"))
        photos_ok = self.demo or self.pub["fieldPhotos"]
        for rec in recs:
            files = rec.pop("photos", [])
            rec["photos"] = []
            for rel in files if photos_ok else []:
                dst = self.out / "photos" / Path(rel).name
                dst.parent.mkdir(parents=True, exist_ok=True)
                shutil.copyfile(self.src / rel, dst)
                rec["photos"].append(f"photos/{dst.name}")
        return self.json("statistics/survey.json", {"records": recs, "synthetic": self.demo})

    def geotiffs(self) -> None:
        if not (self.demo or self.pub["geotiffDownloads"]):
            return
        for role, keys in self.cat.get("publishGeotiff", {}).items():
            files = {"static": self.cat["static"].get(role)} if role in self.cat["static"] else self.cat["dated"].get(role, {})
            for key in keys:
                if not files.get(key):
                    continue
                rel = f"geotiff/{role}_{key}{'_DEMO' if self.demo else ''}.tif"
                (self.out / "geotiff").mkdir(parents=True, exist_ok=True)
                shutil.copyfile(self.src / files[key], self.out / rel)
                self.assets[role].setdefault("geotiff", {})[key] = rel

    def layers(self) -> list[dict[str, Any]]:
        out = []
        for lay in self.registry["layers"]:
            lay = dict(lay)
            if lay.get("classes") == "firemon":
                lay["classes"] = self.qa["firemon"]["classes"]
            elif lay.get("classes") == "data":
                lay["classes"] = self.cat.get("classes", {}).get(lay["id"], [])
            if a := self.assets.get(lay["id"]):
                lay["asset"] = a
                if lay.get("autoDomain") and a.get("range"):
                    lay["domain"] = [float(np.floor(a["range"][0] / 50) * 50), float(np.ceil(a["range"][1] / 50) * 50)]
            if lay["id"] in self.unavailable:
                lay["unavailableReason"] = self.unavailable[lay["id"]]
            out.append(lay)
        known = {x["id"] for x in out}
        out += [{"id": k, "group": "internal", "title": {"en": k, "ko": k}, "kind": "continuous", "temporal": "monthly", "asset": a}
                for k, a in self.assets.items() if k not in known]
        return out


def _geojson(gdf: gpd.GeoDataFrame) -> str:
    def rnd(x):
        return [rnd(v) for v in x] if isinstance(x, (list, tuple)) else round(x, 6)

    feats = []
    for f in gdf.iterfeatures(na="drop", drop_id=True):
        f["geometry"]["coordinates"] = rnd(f["geometry"]["coordinates"])
        feats.append(f)
    return json.dumps({"type": "FeatureCollection", "features": feats}, separators=(",", ":"))


def write_empty(out: Path) -> None:
    """Production manifest for a repository that has no approved research data yet."""
    reg, qa = config.load("layers"), config.load("qaqc")
    layers = []
    for lay in reg["layers"]:
        lay = dict(lay)
        lay["classes"] = qa["firemon"]["classes"] if lay.get("classes") == "firemon" else [] if lay.get("classes") == "data" else lay.get("classes")
        layers.append({k: v for k, v in lay.items() if v is not None})
    config.write_json(out / "manifest.json", {
        "schemaVersion": 1, "mode": "production", "status": "empty", "title": "Chuksancheon watershed", "generatedAt": None,
        "grid": None, "conditions": {}, "latestValid": None, "dates": [], "groups": reg["groups"], "layers": layers, "resources": {}})


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--source", type=Path)
    ap.add_argument("--out", type=Path, required=True)
    ap.add_argument("--empty", action="store_true", help="write an empty production manifest")
    args = ap.parse_args()
    logging.basicConfig(level=logging.INFO, format="%(levelname)s %(message)s")
    if args.empty:
        if (args.out / "manifest.json").exists() and json.loads((args.out / "manifest.json").read_text())["status"] == "ready":
            raise SystemExit("Refusing to replace a ready manifest with an empty one")
        write_empty(args.out)
        return 0
    if not args.source:
        ap.error("--source is required")
    if args.out.exists() and any(args.out.iterdir()):
        raise SystemExit(f"{args.out} is not empty. Export to a new staging folder, then run pipeline.validation.publish.")
    try:
        m = Exporter(args.source, args.out).run()
    except ExportError as e:
        print(f"Export stopped: {e}", file=sys.stderr)
        return 1
    log.info("%s: %d dates, latest valid %s", m["mode"], len(m["dates"]), m["latestValid"])
    return 0


if __name__ == "__main__":
    sys.exit(main())
