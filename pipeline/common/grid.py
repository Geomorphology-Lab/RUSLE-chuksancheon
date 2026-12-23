"""Analysis grid definition and strict raster reading.

Rasters are never resampled implicitly: a raster that is not on the reference grid is an error.
NoData always becomes NaN, never 0.
"""

from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path

import numpy as np
import rasterio
from affine import Affine
from pyproj import Transformer


class GridMismatch(ValueError):
    pass


@dataclass(frozen=True)
class Grid:
    crs: str
    transform: tuple[float, float, float, float, float, float]
    width: int
    height: int

    @property
    def affine(self) -> Affine:
        return Affine(*self.transform)

    @property
    def resolution(self) -> float:
        return self.transform[0]

    @property
    def shape(self) -> tuple[int, int]:
        return (self.height, self.width)

    @property
    def pixel_area_ha(self) -> float:
        return abs(self.transform[0] * self.transform[4]) / 10_000

    @property
    def bounds(self) -> tuple[float, float, float, float]:
        a, _, c, _, e, f = self.transform
        return (c, f + e * self.height, c + a * self.width, f)

    @classmethod
    def from_dataset(cls, ds: rasterio.DatasetReader) -> Grid:
        crs = ds.crs.to_string() if ds.crs else ""
        return cls(crs, tuple(float(v) for v in tuple(ds.transform)[:6]), ds.width, ds.height)

    def differences(self, other: Grid, tol: float = 1e-6) -> list[str]:
        out = []
        if self.crs != other.crs:
            out.append(f"CRS {other.crs or 'missing'} != {self.crs}")
        if self.shape != other.shape:
            out.append(f"shape {other.shape} != {self.shape}")
        if not np.allclose(self.transform, other.transform, atol=tol, rtol=0):
            out.append(f"transform {other.transform} != {self.transform}")
        return out

    def corners_lonlat(self) -> list[list[float]]:
        """Top-left, top-right, bottom-right, bottom-left (the order MapLibre image sources use)."""
        x0, y0, x1, y1 = self.bounds
        tf = Transformer.from_crs(self.crs, "EPSG:4326", always_xy=True)
        return [[round(v, 8) for v in tf.transform(x, y)] for x, y in ((x0, y1), (x1, y1), (x1, y0), (x0, y0))]


def read_raster(path: Path, grid: Grid | None = None, band: int = 1) -> tuple[np.ndarray, Grid]:
    """Read one band as float64 with NoData as NaN; raise GridMismatch when it is off-grid."""
    with rasterio.open(path) as ds:
        found = Grid.from_dataset(ds)
        if grid is not None and (diff := grid.differences(found)):
            raise GridMismatch(f"{path.name}: " + "; ".join(diff))
        data = ds.read(band).astype("float64")
        if ds.nodata is not None and not np.isnan(ds.nodata):
            data[data == ds.nodata] = np.nan
        return data, found


def write_raster(
    path: Path, data: np.ndarray, grid: Grid, *, nodata: float = -9999.0, dtype: str = "float32", tags: dict | None = None
) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    arr = data if data.ndim == 3 else data[None]
    out = np.where(np.isfinite(arr), arr, nodata).astype(dtype)
    predictor = 3 if dtype.startswith("float") else 2
    with rasterio.open(
        path, "w", driver="GTiff", height=grid.height, width=grid.width, count=arr.shape[0], dtype=dtype,
        crs=grid.crs, transform=grid.affine, nodata=nodata, compress="deflate", predictor=predictor,
    ) as ds:
        ds.write(out)
        ds.update_tags(**{k: str(v) for k, v in (tags or {}).items()})


def common_valid_mask(*arrays: np.ndarray) -> np.ndarray:
    """Pixels valid in every input. Comparisons between dates must be restricted to this mask."""
    mask = np.isfinite(arrays[0])
    for a in arrays[1:]:
        if a.shape != mask.shape:
            raise GridMismatch(f"array shape {a.shape} != {mask.shape}")
        mask &= np.isfinite(a)
    return mask
