"""Generate a SYNTHETIC source catalog for UI and pipeline testing.

Nothing here describes the Chuksancheon watershed. The terrain is random noise, and it is placed in
open water in the East Sea so that it cannot be mistaken for a real basin on any map.
The output goes through exactly the same export code as real research data.

    python -m pipeline.demo.generate_synthetic work/demo_source
"""

from __future__ import annotations

import heapq
import json
import sys
from datetime import date, timedelta
from pathlib import Path

import geopandas as gpd
import numpy as np
import pandas as pd
from pyproj import Transformer
from rasterio.features import shapes
from scipy.ndimage import distance_transform_edt, gaussian_filter, uniform_filter
from shapely.geometry import LineString, Point, shape
from shapely.ops import unary_union

from pipeline.common import config
from pipeline.common.grid import Grid, write_raster

SEED = 20250325
RES = 20.0
ORIGIN_LONLAT = (130.6, 36.8)  # open sea
NEIGH = [(-1, -1), (-1, 0), (-1, 1), (0, -1), (0, 1), (1, -1), (1, 0), (1, 1)]
RASTER_DATES = ["2025-03-14", "2025-04-08", "2025-05-18", "2025-06-12", "2025-07-27", "2025-09-05", "2025-10-20", "2025-11-19",
                "2026-01-13", "2026-03-14", "2026-05-08", "2026-06-22", "2026-08-26", "2026-10-15", "2026-11-19", "2026-12-09"]
COVERAGE = {"2025-07-27": 0.74, "2026-06-22": 0.81, "2026-08-26": 0.9, "2026-12-09": 0.48}
# Seasonal means by forest type (pine, broadleaf, mixed, non-forest).
NDVI0 = np.array([0.66, 0.52, 0.60, 0.42])
NDVI1 = np.array([0.09, 0.27, 0.18, 0.20])


def noise(rng, shape_, sigma):
    x = gaussian_filter(rng.standard_normal(shape_), sigma, mode="reflect")
    return (x - x.mean()) / x.std()


def drainage(z: np.ndarray):
    """Priority-flood fill with D8 receivers; returns filled DEM, receiver index and processing order."""
    h, w = z.shape
    filled, recv = z.copy(), np.full(z.size, -1)
    done = np.zeros(z.shape, bool)
    heap, order = [], []
    for r in range(h):
        for c in range(w):
            if r in (0, h - 1) or c in (0, w - 1):
                heapq.heappush(heap, (z[r, c], r, c))
                done[r, c] = True
    while heap:
        _, r, c = heapq.heappop(heap)
        order.append(r * w + c)
        for dr, dc in NEIGH:
            a, b = r + dr, c + dc
            if 0 <= a < h and 0 <= b < w and not done[a, b]:
                done[a, b] = True
                filled[a, b] = max(z[a, b], filled[r, c] + 1e-3)
                recv[a * w + b] = r * w + c
                heapq.heappush(heap, (filled[a, b], a, b))
    return filled, recv, np.array(order)


def terrain(rng):
    h, w = 300, 360
    yy, xx = np.mgrid[0:h, 0:w]
    bowl = 130 * np.abs(yy - h / 2 - 22 * np.sin(xx / 45)) / (h / 2)
    z = 40 + 0.62 * (w - xx) + bowl + 95 * noise(rng, (h, w), 17) + 34 * noise(rng, (h, w), 7) + 1.2 * noise(rng, (h, w), 2)
    z -= z.min() - 6
    z, recv, order = drainage(z)
    acc = np.ones(z.size)
    for i in order[::-1]:
        if recv[i] >= 0:
            acc[recv[i]] += acc[i]
    target = 15500  # deliberately not the size of the real basin
    inner = np.zeros(z.shape, bool)
    inner[4:-4, 4:-4] = True
    outlet = int(np.argmin(np.where(inner.ravel(), np.abs(acc - target), np.inf)))
    member = np.zeros(z.size, bool)
    member[outlet] = True
    for i in order:
        if recv[i] >= 0 and member[recv[i]]:
            member[i] = True
    basin = member.reshape(z.shape)
    rows, cols = np.where(basin.any(1))[0], np.where(basin.any(0))[0]
    r0, r1, c0, c1 = rows[0] - 3, rows[-1] + 4, cols[0] - 3, cols[-1] + 4
    cut = np.s_[max(r0, 0):r1, max(c0, 0):c1]
    return z, recv, acc.reshape(z.shape), basin, cut


def month_season(d: date) -> float:
    """0 in midwinter, 1 in midsummer."""
    return 0.5 - 0.5 * np.cos(2 * np.pi * (d.timetuple().tm_yday - 25) / 365.25)


class World:
    def __init__(self):
        self.rng = np.random.default_rng(SEED)
        z, recv, acc, basin, cut = terrain(self.rng)
        w = z.shape[1]
        x0, y0 = Transformer.from_crs("EPSG:4326", "EPSG:32652", always_xy=True).transform(*ORIGIN_LONLAT)
        x0, y0 = round(x0 / RES) * RES + cut[1].start * RES, round(y0 / RES) * RES - cut[0].start * RES
        self.z, self.acc, self.basin = z[cut], acc[cut], basin[cut]
        self.grid = Grid("EPSG:32652", (RES, 0.0, x0, 0.0, -RES, y0), self.z.shape[1], self.z.shape[0])
        self.lines = self._streams(z, recv, acc, basin, cut, w)
        self._derive()

    def xy(self, r, c):
        a, _, x0, _, e, y0 = self.grid.transform
        return x0 + a * (c + 0.5), y0 + e * (r + 0.5)

    def _streams(self, z, recv, acc, basin, cut, w):
        chan = (acc > 350) & basin
        out = []
        for i in np.flatnonzero(chan.ravel()):
            j = recv[i]
            if j >= 0 and chan.ravel()[j]:
                p = [divmod(int(k), w) for k in (i, j)]
                out.append((LineString([self.xy(r - cut[0].start, c - cut[1].start) for r, c in p]), 1 + int(acc.ravel()[i] > 1500) + int(acc.ravel()[i] > 6000)))
        return out

    def _derive(self):
        rng, z = self.rng, self.z
        gy, gx = np.gradient(z, RES)
        self.slope = np.degrees(np.arctan(np.hypot(gx, gy)))
        self.aspect = np.degrees(np.arctan2(-gx, gy)) % 360
        s, a = np.radians(self.slope), np.radians(self.aspect)
        self.hill = 255 * np.clip(np.sin(np.radians(45)) * np.cos(s) + np.cos(np.radians(45)) * np.sin(s) * np.cos(np.radians(315) - a), 0, 1)
        self.tpi = z - uniform_filter(z, 15)
        self.solar = 1350 - 420 * np.sin(s) * np.cos(a) - 180 * np.sin(s)
        self.dist = distance_transform_edt(~((self.acc > 350) & self.basin)) * RES
        self.ls = np.minimum((self.acc.clip(max=40) * RES / 22.13) ** 0.4 * (np.sin(s) / 0.0896) ** 1.3, 60) + 0.03
        f = noise(rng, z.shape, 12) + 0.03 * self.tpi - 0.5 * np.cos(a)
        self.forest = np.digitize(f, [-0.6, 0.35]).astype(float)  # 0 broadleaf, 1 mixed, 2 pine
        self.forest = np.choose(self.forest.astype(int), [2, 3, 1]).astype(float)
        self.forest[(self.dist < 60) & (self.slope < 9)] = 4
        self.cover = np.where(self.forest == 4, np.where(noise(rng, z.shape, 5) > 0.2, 2, 3), 1).astype(float)
        self.soil = 1.0 + np.digitize(noise(rng, z.shape, 15), [-0.5, 0.6])
        self.k = np.choose(self.soil.astype(int) - 1, [0.024, 0.033, 0.042]) + 0.0015 * noise(rng, z.shape, 4)
        sev = 0.5 + 0.34 * noise(rng, z.shape, 14) + 0.012 * self.tpi + 0.08 * (self.forest == 1) - 0.25 * (self.forest == 4) - 0.06 * np.cos(a)
        self.sev = np.clip(sev, 0, 1)
        self.patch = 0.025 * noise(rng, z.shape, 9)
        self.resprout = np.clip(0.85 + 0.25 * noise(rng, z.shape, 10) + 0.25 * (self.forest == 2) - 0.2 * (self.forest == 1), 0.2, 1.6)

    def base(self, index: str, d: date) -> np.ndarray:
        s, t = month_season(d), self.forest.astype(int) - 1
        ndvi = NDVI0[t] + NDVI1[t] * s + self.patch
        if index == "ndvi":
            return ndvi
        if index == "ndmi":
            return 0.62 * ndvi - 0.18 + 0.05 * s - 0.03 * np.cos(np.radians(self.aspect - 180))
        return 0.95 * ndvi - 0.06 + self.patch

    def field(self, index: str, d: date, year_effect: float = 0.0) -> np.ndarray:
        x = self.base(index, d) + year_effect
        fire = date.fromisoformat(config.load("project")["wildfire"]["date"])
        if d > fire:
            yrs = (d - fire).days / 365.25
            loss = {"ndvi": 0.46, "ndmi": 0.42, "nbr": 0.86}[index]
            rec = 1 - np.exp(-{"ndvi": 0.75, "ndmi": 0.5, "nbr": 0.42}[index] * yrs * self.resprout)
            x = x - loss * self.sev * (1 - rec) * (0.85 + 0.3 * month_season(d))
        return x


def main(out: Path) -> None:
    w = World()
    rng, grid, basin = np.random.default_rng(SEED + 1), w.grid, w.basin
    ins = lambda x: np.where(basin, x, np.nan)
    cat: dict = {"mode": "demo", "title": "SYNTHETIC demonstration basin", "generatedAt": "2026-12-23T00:00:00+00:00",
                 "notes": ["All values are synthetic and were created for interface and pipeline testing.",
                           "The terrain is random noise placed offshore in the East Sea. It is not the Chuksancheon watershed.",
                           "C, R, the dNBR offset sign and the cumulative deficit use placeholder methods, not those of the study."],
                 "static": {}, "dated": {}, "baseline": {}, "imagery": {}}

    def put(rel, data, **tags):
        write_raster(out / rel, ins(data), grid, tags={"synthetic": "true", **tags})
        return rel

    units = {"dem": "m", "slope": "degree", "aspect": "degree", "tpi": "m", "solar": "kWh m-2 yr-1", "dist_stream": "m",
             "flow_acc": "cells", "k_factor": "t ha h ha-1 MJ-1 mm-1", "ls_factor": "1", "hillshade": "1"}
    for role, x in {"dem": w.z, "hillshade": w.hill, "slope": w.slope, "aspect": w.aspect, "tpi": w.tpi, "solar": w.solar,
                    "flow_acc": w.acc, "dist_stream": w.dist, "k_factor": w.k, "ls_factor": w.ls}.items():
        cat["static"][role] = put(f"static/{role}.tif", x, unit=units[role])
    for role, x in {"forest_type": w.forest, "land_cover": w.cover, "soil_map": w.soil}.items():
        cat["static"][role] = put(f"static/{role}.tif", x, unit="class")
    cat["classes"] = {
        "forest_type": [{"id": 1, "color": "#1f6f54", "en": "Coniferous", "ko": "침엽수림"}, {"id": 2, "color": "#8dbb4f", "en": "Broadleaf", "ko": "활엽수림"},
                        {"id": 3, "color": "#4f9d8f", "en": "Mixed", "ko": "혼효림"}, {"id": 4, "color": "#d9c27a", "en": "Non-forest", "ko": "비산림"}],
        "land_cover": [{"id": 1, "color": "#3b7d5a", "en": "Forest", "ko": "산림"}, {"id": 2, "color": "#e2c35c", "en": "Cropland", "ko": "농경지"},
                       {"id": 3, "color": "#b9d08b", "en": "Grassland", "ko": "초지"}],
        "soil_map": [{"id": 1, "color": "#e8d3a9", "en": "Synthetic soil A", "ko": "합성 토양 A"}, {"id": 2, "color": "#c59b6d", "en": "Synthetic soil B", "ko": "합성 토양 B"},
                     {"id": 3, "color": "#86583a", "en": "Synthetic soil C", "ko": "합성 토양 C"}]}

    # Vectors
    poly = unary_union([shape(g) for g, v in shapes(basin.astype("uint8"), mask=basin, transform=grid.affine) if v == 1])
    gpd.GeoDataFrame(geometry=[poly], crs=grid.crs).to_file(out / "boundary.geojson", driver="GeoJSON")
    st = gpd.GeoDataFrame({"order": [o for _, o in w.lines]}, geometry=[g for g, _ in w.lines], crs=grid.crs)
    merged = st.dissolve("order").reset_index()
    merged["geometry"] = merged.geometry.line_merge()
    merged.to_file(out / "streams.geojson", driver="GeoJSON")
    cat |= {"boundary": "boundary.geojson", "streams": "streams.geojson"}

    # Dated index rasters
    for d_ in RASTER_DATES:
        d = date.fromisoformat(d_)
        cloud = noise(rng, grid.shape, 11)
        share = COVERAGE.get(d_, 0.985)
        ok = cloud <= np.quantile(cloud[basin], share)
        fields = {}
        for i in ("ndvi", "ndmi", "nbr"):
            x = np.clip(w.field(i, d) + 0.012 * noise(rng, grid.shape, 1.2), -0.95, 0.95)
            fields[i] = x
            cat["dated"].setdefault(i, {})[d_] = put(f"dated/{i}_{d_}.tif", np.where(ok, x, np.nan), nir_band="synthetic", unit="1")
        cat["dated"].setdefault("valid_mask", {})[d_] = put(f"dated/valid_{d_}.tif", ok.astype(float))
        cat["dated"].setdefault("cloud_mask", {})[d_] = put(f"dated/cloud_{d_}.tif", (~ok).astype(float))
        shade = (0.45 + 0.55 * w.hill / w.hill[basin].max())[None]
        g, m = np.clip(fields["ndvi"], 0, 1)[None], np.clip(fields["ndmi"] + 0.3, 0, 1)[None]
        def mix(a, b, t):
            return np.array(a)[:, None, None] * (1 - t) + np.array(b)[:, None, None] * t
        rgb = {"true_color": mix([150, 118, 92], [38, 84, 44], g), "false_color": mix([120, 130, 128], [205, 40, 52], g),
               "swir": mix([196, 92, 84], [44, 150, 70], (g + m) / 2)}
        for role, img in rgb.items():
            img = np.where(ok[None], img * shade, 236)
            rel = f"imagery/{role}_{d_}.tif"
            write_raster(out / rel, np.clip(img, 0, 255), grid, nodata=0, dtype="uint8")
            cat["imagery"].setdefault(role, {})[d_] = rel

    # Baseline climatology and long observation table
    rows, clim = [], []
    for i in ("ndvi", "ndmi", "nbr"):
        for m in range(1, 13):
            f = w.base(i, date(2022, m, 15))
            cat["baseline"].setdefault(i, {})[f"{m:02d}"] = put(f"baseline/{i}_{m:02d}.tif", f, nir_band="synthetic", unit="1")
            med = float(f[basin].mean())
            clim.append({"index": i, "month": m, "p25": med - 0.022, "median": med, "p75": med + 0.02})
    d = date(2019, 1, 6)
    while d <= date(2026, 12, 12):
        cov = float(np.clip(rng.beta(2.2, 0.9) * 100, 5, 99.6))
        cov = cov * 0.6 if 6 <= d.month <= 8 else cov
        if cov > 25 and all(abs((d - date.fromisoformat(x)).days) > 5 for x in RASTER_DATES):
            e = 0.018 * np.sin(d.year * 2.1) + 0.012 * rng.standard_normal()
            rows.append({"date": d.isoformat(), "coverage": round(cov, 1), **{i: round(float(w.field(i, d, e)[basin].mean()), 4) for i in ("ndvi", "ndmi", "nbr")}})
        d += timedelta(days=int(rng.integers(8, 14)))
    pd.DataFrame(rows).to_csv(out / "observations.csv", index=False)
    pd.DataFrame(clim).to_csv(out / "climatology.csv", index=False)
    cat |= {"observations": "observations.csv", "climatology": "climatology.csv"}

    # Rain: synthetic storms define the event table directly, so no separation rule is implied.
    hours = pd.date_range("2019-01-01", "2026-12-20 23:00", freq="h")
    mm = np.zeros(len(hours))
    events = []
    t = 30
    while t < len(hours) - 60:
        month = hours[t].month
        wet = 1 + 2.4 * (month in (7, 8, 9)) + 0.6 * (month in (4, 5, 6, 10))
        n = int(rng.integers(3, 14 + 6 * wet))
        depth = rng.gamma(1.1, 7.5 * wet)
        prof = rng.gamma(0.8, 1, n)
        prof = np.round(prof / prof.sum() * depth, 1)
        if prof.sum() > 0.5:
            mm[t:t + n] += prof
            ei = round(float(0.21 * prof.sum() * prof.max() ** 1.05), 1)
            events.append({"start": hours[t].strftime("%Y-%m-%dT%H:%M"), "end": hours[t + n - 1].strftime("%Y-%m-%dT%H:%M"), "durationH": n,
                           "totalMm": round(float(prof.sum()), 1), "maxHourlyMm": float(prof.max()), "erosivity": ei})
        t += n + int(rng.exponential(150 / wet)) + 8
    mm[44000:44031] = np.nan  # reporting gaps exercise the NoData handling
    mm[61010:61019] = np.nan
    pd.DataFrame({"time": hours.strftime("%Y-%m-%d %H:%M"), "mm": np.round(mm, 1)}).to_csv(out / "rain_hourly.csv", index=False)
    ev = pd.DataFrame(events)
    ev.to_csv(out / "rain_events.csv", index=False)
    monthly = ev.assign(m=pd.to_datetime(ev["start"]).dt.to_period("M").dt.to_timestamp()).groupby("m")["erosivity"].sum()
    monthly = monthly.reindex(pd.date_range("2019-01-01", "2026-12-01", freq="MS"), fill_value=0.0)
    by, periods = {}, {}
    for d_ in RASTER_DATES:
        end = pd.Timestamp(d_).to_period("M").to_timestamp() - pd.offsets.MonthBegin(1)
        span = monthly[(monthly.index > end - pd.DateOffset(months=12)) & (monthly.index <= end)]
        by[d_] = round(float(span.sum()), 1)
        periods[d_] = f"{span.index[0]:%Y-%m} – {span.index[-1]:%Y-%m}"
    config.write_json(out / "r_factor.json", {
        "method": "Synthetic placeholder: sum of the 12 complete months before the observation, from made-up event values",
        "monthly": {t.strftime("%Y-%m-%d"): round(float(v), 1) for t, v in monthly.items()}, "byDate": by, "periods": periods})
    cat |= {"rainHourly": "rain_hourly.csv", "rainEvents": "rain_events.csv", "rFactor": "r_factor.json",
            "rainEventsMethod": "Synthetic storms written by the demo generator; no separation rule was applied"}

    # Sites: three tight clusters, so the zoomed site map has something to separate.
    pts = []
    cand = np.argwhere(basin & (w.slope > 8) & (w.dist > 60))
    quant = [np.quantile(w.sev[basin], q) for q in (0.15, 0.6, 0.95)]
    centres = [cand[np.argmin(np.abs(w.sev[cand[:, 0], cand[:, 1]] - q) + 0.002 * rng.random(len(cand)))] for q in quant]
    for n in range(10):
        r, c = centres[n % 3] + rng.integers(-4, 5, 2)
        near = cand[np.argmin(((cand - [r, c]) ** 2).sum(1))]
        x, y = w.xy(*near)
        s = float(w.sev[tuple(near)])
        pts.append({"id": f"DEMO-{n + 1}", "geometry": Point(x + rng.uniform(-6, 6), y + rng.uniform(-6, 6)),
                    "microbial": json.dumps({"bacteriaShannon": round(6.4 - 1.1 * s + rng.normal(0, .15), 2), "fungiShannon": round(4.3 - 1.3 * s + rng.normal(0, .15), 2),
                                             "bacteriaChao1": int(2900 - 700 * s + rng.normal(0, 90)), "sampledOn": "2025-09-06"})})
    gpd.GeoDataFrame(pts, crs=grid.crs).to_file(out / "sites.geojson", driver="GeoJSON")
    survey = []
    for d_, idx in (("2025-04-19", range(10)), ("2025-09-06", range(10)), ("2026-05-12", (0, 1, 2, 5, 7))):
        for n in idx:
            survey.append({"id": f"DEMO-{d_}-{n + 1:02d}", "date": d_, "siteId": f"DEMO-{n + 1}", "surveyor": "Demo",
                           "soilMoisturePct": round(float(rng.uniform(9, 31)), 1), "litterDepthCm": round(float(rng.uniform(0, 4)), 1),
                           "groundCoverPct": int(rng.integers(5, 90)), "note": "Synthetic record for interface testing",
                           "photos": ["photos/demo_placeholder.svg"] if n < 3 else []})
    config.write_json(out / "survey.json", survey)
    (out / "photos").mkdir(exist_ok=True)
    (out / "photos/demo_placeholder.svg").write_text(
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 480 320"><rect width="480" height="320" fill="#dfe5e8"/>'
        '<path d="M0 0L480 320M480 0L0 320" stroke="#c3ccd1"/><rect x="90" y="128" width="300" height="64" fill="#fff"/>'
        '<text x="240" y="156" text-anchor="middle" font-family="sans-serif" font-size="17" fill="#17324d">DEMO PLACEHOLDER</text>'
        '<text x="240" y="178" text-anchor="middle" font-family="sans-serif" font-size="13" fill="#4d5f6e">Not a photograph</text></svg>\n', encoding="utf-8")
    cat |= {"station": {"network": "Synthetic station", "id": ""}, "sites": "sites.geojson", "survey": "survey.json",
            "publishGeotiff": {"dem": ["static"], "slope": ["static"], "k_factor": ["static"], "ls_factor": ["static"], **{i: ["2025-03-14", "2025-04-08", "2025-09-05"] for i in ("ndvi", "ndmi", "nbr")}}}
    config.write_json(out / "catalog.json", cat, compact=False)
    print(f"Synthetic basin {basin.sum() * 0.0004:.2f} km2, grid {grid.shape}, relief {w.z[basin].min():.0f}-{w.z[basin].max():.0f} m, "
          f"mean slope {w.slope[basin].mean():.1f}, R {by}")


if __name__ == "__main__":
    target = Path(sys.argv[1] if len(sys.argv) > 1 else "work/demo_source")
    target.mkdir(parents=True, exist_ok=True)
    main(target)
