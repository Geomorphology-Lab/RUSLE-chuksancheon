"""Validate everything under public/data before it is deployed."""

from __future__ import annotations

import gzip
import json
import sys
from datetime import date
from pathlib import Path
from typing import Any

import numpy as np

from pipeline.common import config

DTYPES = {"int16": "<i2", "uint8": "u1", "float32": "<f4"}


def _walk_keys(node: Any):
    if isinstance(node, dict):
        for k, v in node.items():
            yield k, v
            yield from _walk_keys(v)
    elif isinstance(node, list):
        for v in node:
            yield from _walk_keys(v)


def read_grid(path: Path, asset: dict[str, Any]) -> np.ndarray:
    raw = np.frombuffer(gzip.decompress(path.read_bytes()), dtype=DTYPES[asset["dtype"]])
    out = raw.astype("float64") * asset.get("scale", 1)
    nd = asset["nodata"]
    out[np.isnan(raw) if nd is None else raw == nd] = np.nan
    return out


def validate_manifest(path: Path) -> list[str]:
    errors: list[str] = []
    if not path.exists():
        return [f"{path} is missing"]
    base = path.parent
    m = json.loads(path.read_text(encoding="utf-8"))
    if m.get("schemaVersion") != 1:
        errors.append("unsupported schemaVersion")
    if m.get("mode") not in {"demo", "production"}:
        return [*errors, "mode must be demo or production"]
    if m["status"] == "contract":
        # Contents are checked by scripts/data (npm run data:publish and the build), approval is checked here too.
        return errors if config.load("publication")["productionApproved"] else [*errors, "research data is present but productionApproved is false"]
    if m["status"] == "empty":
        if any(lay.get("asset") for lay in m["layers"]):
            errors.append("manifest is empty but lists assets")
        return errors

    qa = config.load("qaqc")
    grid = m["grid"]
    if grid["crs"] != qa["crs"] or grid["transform"][0] != qa["resolutionM"]:
        errors.append("grid CRS or resolution differs from config/qaqc.json")
    size = grid["width"] * grid["height"]
    for lay in m["layers"]:
        asset = lay.get("asset")
        if not asset:
            continue
        for key, rel in asset["files"].items():
            f = base / rel
            if not f.exists():
                errors.append(f"{lay['id']}[{key}]: {rel} is missing")
                continue
            if asset["dtype"] == "image":
                continue
            values = read_grid(f, asset)
            if values.size != size:
                errors.append(f"{lay['id']}[{key}]: {values.size} cells, expected {size}")
                continue
            ok = values[np.isfinite(values)]
            rng = qa["plausibleRange"].get(lay["id"].replace("_baseline", ""))
            if not ok.size:
                errors.append(f"{lay['id']}[{key}]: no valid pixels")
            elif rng and (ok.min() < rng[0] - 1e-3 or ok.max() > rng[1] + 1e-3):
                errors.append(f"{lay['id']}[{key}]: {ok.min():.4g}..{ok.max():.4g} outside {rng}")
        for rel in (asset.get("geotiff") or {}).values():
            if not (base / rel).exists():
                errors.append(f"{lay['id']}: {rel} is missing")
    for rel in m["resources"].values():
        if rel and not (base / rel).exists():
            errors.append(f"resource {rel} is missing")

    dates = [d["date"] for d in m["dates"]]
    if dates != sorted(set(dates)):
        errors.append("dates are not unique and ascending")
    for d in dates:
        date.fromisoformat(d)
    minimum = qa["minimumValidBasinCoveragePct"]
    for d in m["dates"]:
        if d["valid"] != (d["coveragePct"] >= minimum):
            errors.append(f"{d['date']}: valid flag disagrees with the {minimum}% coverage rule")
    valid = [d["date"] for d in m["dates"] if d["valid"]]
    if m["latestValid"] != (valid[-1] if valid else None):
        errors.append("latestValid is not the most recent date that passes QA")

    if m["mode"] == "production":
        errors += _restricted(base, m)
    return errors


def _restricted(base: Path, m: dict[str, Any]) -> list[str]:
    """Second line of defence: production files must not contain anything config/publication.json withholds."""
    pub = config.load("publication")
    errors = []
    if not pub["productionApproved"]:
        errors.append("research data is present but productionApproved is false in config/publication.json")
    for rel in m["resources"].values():
        if not rel:
            continue
        data = json.loads((base / rel).read_text(encoding="utf-8"))
        if any(k == "synthetic" and v for k, v in _walk_keys(data)):
            errors.append(f"{rel}: synthetic data in a production build")
        if rel.endswith("provenance.json") and not pub["methodParameters"]:
            named = [k for k, v in data.get("methods", {}).items() if isinstance(v, dict) and any((v.get("parameters") or {}).values())]
            if named or data.get("dnbrOffset") is not None:
                errors.append(f"{rel}: study parameters are published but methodParameters is false")
        if rel.endswith("r_factor.json") and not pub["fixedR"] and (data.get("fixed") or {}).get("value") is not None:
            errors.append(f"{rel}: the fixed R is published but fixedR is false")
        if rel.endswith("sites.json"):
            for k, v in _walk_keys(data):
                if v is None:
                    continue
                if k in {"easting", "northing", "lon", "lat"} and pub["siteCoordinates"] == "hidden":
                    errors.append(f"{rel}: '{k}' is published but siteCoordinates is hidden")
                if k in {"attributes", "series"} and v and pub["siteCoordinates"] != "exact" and not pub["siteValues"]:
                    errors.append(f"{rel}: '{k}' can reveal a hidden site position (siteValues is false)")
                if k == "microbial" and not pub["microbialData"]:
                    errors.append(f"{rel}: microbial data is published but microbialData is false")
        if rel.endswith("survey.json") and data and not pub["surveyRecords"]:
            errors.append(f"{rel}: survey records are published but surveyRecords is false")
    if not pub["geotiffDownloads"] and any((lay.get("asset") or {}).get("geotiff") for lay in m["layers"]):
        errors.append("GeoTIFF downloads are published but geotiffDownloads is false")
    return sorted(set(errors))


def main() -> int:
    root = Path(sys.argv[1]) if len(sys.argv) > 1 else config.PUBLIC_DATA
    failed = False
    for mode in ("production", "demo"):
        path = root / mode / "manifest.json"
        errors = validate_manifest(path)
        if path.exists() and json.loads(path.read_text(encoding="utf-8")).get("mode") != mode:
            errors.append(f"{mode}/ contains a manifest of another mode")
        failed |= bool(errors)
        print(f"{mode}: " + ("OK" if not errors else f"{len(errors)} problem(s)"))
        for e in errors:
            print(f"  - {e}")
    return int(failed)


if __name__ == "__main__":
    sys.exit(main())
