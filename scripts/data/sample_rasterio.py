"""Reference values for `npm run test:real`, read with Rasterio and pyproj instead of the site's own code.

python3 scripts/data/sample_rasterio.py <web_dataset folder> <out.json> [seed]
"""

import json
import sys
from pathlib import Path

import numpy as np
import rasterio
from pyproj import Transformer
from rasterio.features import geometry_mask


def number(v):
    v = float(v)
    return v if np.isfinite(v) else None


def valid_of(a, nodata):
    ok = np.isfinite(a.astype("float64"))
    return ok if nodata is None else ok & (a != np.asarray(nodata).astype(a.dtype))


def main(root: Path, out: Path, seed: int) -> None:
    rng = np.random.default_rng(seed)
    layers = [x for x in json.loads((root / "manifest/layers.json").read_text())["layers"] if x["values_url"]]
    geo = Transformer.from_crs(32652, 4326, always_xy=True)
    samples, polygons = [], []
    for x in layers:
        with rasterio.open(root / x["values_url"]) as src:
            a, t, nd = src.read(1), src.transform, src.nodata
            ok = valid_of(a, nd)
            near = np.zeros_like(ok)  # valid cells that touch a NoData cell
            pad = np.pad(ok, 1, constant_values=True)
            for dr, dc in ((-1, 0), (1, 0), (0, -1), (0, 1)):
                near |= ~pad[1 + dr : pad.shape[0] - 1 + dr, 1 + dc : pad.shape[1] - 1 + dc]
            groups = [("valid", ok, 3), ("boundary", ok & near, 2), ("nodata", ~ok, 1)]
            for kind, mask, n in groups:
                cells = np.flatnonzero(mask)
                if not cells.size:
                    continue
                for i in rng.choice(cells, min(n, cells.size), replace=False):
                    r, c = divmod(int(i), a.shape[1])
                    # Anywhere in the cell, close to its edges too, so rounding instead of floor would show.
                    e, s = t.c + t.a * (c + rng.uniform(0.01, 0.99)), t.f + t.e * (r + rng.uniform(0.01, 0.99))
                    row, col = src.index(e, s)
                    assert (row, col) == (r, c)
                    lon, lat = geo.transform(e, s)
                    samples.append({"id": x["id"], "kind": kind, "lon": lon, "lat": lat, "row": r, "col": c, "value": number(a[r, c]) if ok[r, c] else None})
    w, h = layers[0]["width"], layers[0]["height"]
    with rasterio.open(root / layers[0]["values_url"]) as src:
        t = src.transform
    chosen = rng.choice(len(layers), 40, replace=False)
    for k in chosen:
        x = layers[k]
        cr, cc, radius = rng.uniform(0.35, 0.65) * h, rng.uniform(0.35, 0.65) * w, rng.uniform(20, 90)
        ang = np.sort(rng.uniform(0, 2 * np.pi, 7))
        ring = [(t.c + t.a * (cc + radius * np.cos(q)), t.f + t.e * (cr + radius * np.sin(q))) for q in ang]
        with rasterio.open(root / x["values_url"]) as src:
            a = src.read(1)
            inside = geometry_mask([{"type": "Polygon", "coordinates": [[*ring, ring[0]]]}], a.shape, src.transform, invert=True)
            v = a[inside & valid_of(a, src.nodata)].astype("float64")
        stats = None if not v.size else {"n": int(v.size), "mean": v.mean(), "median": np.median(v), "min": v.min(), "max": v.max(), "p95": np.percentile(v, 95)}
        polygons.append({"id": x["id"], "ring": [list(geo.transform(*p)) for p in ring], "stats": stats})
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps({"seed": seed, "layers": len(layers), "samples": samples, "polygons": polygons}))
    print(f"{len(layers)} layers, {len(samples)} pixels, {len(polygons)} polygons")


if __name__ == "__main__":
    main(Path(sys.argv[1]), Path(sys.argv[2]), int(sys.argv[3]) if len(sys.argv) > 3 else 844)
