import { fromArrayBuffer } from 'geotiff';
import type { GridSpec } from '@/types/data';
import type { Grid } from '@/utils/raster';
import type { ValueSpec } from './types';

export type SourceGrid = Pick<GridSpec, 'transform' | 'width' | 'height'>;

/** Whole-cell shift from `from` to `to`, or null when the grids are not on the same lattice. Nothing is ever resampled. */
export function latticeOffset(from: { transform: number[] }, to: { transform: number[] }): [number, number] | null {
  const [a, b, c, d, e, f] = from.transform, [A, B, C, D, E, F] = to.transform;
  if (a !== A || e !== E || b || d || B || D) return null;
  const col = (c - C) / A, row = (f - F) / E;
  return Math.abs(col - Math.round(col)) < 1e-6 && Math.abs(row - Math.round(row)) < 1e-6 ? [Math.round(row), Math.round(col)] : null;
}

/** GeoTIFF values of one layer on the reference grid. NoData, and cells the source does not cover, are NaN. */
export async function decodeValues(buf: ArrayBuffer, l: ValueSpec, target: SourceGrid): Promise<Grid> {
  const image = await (await fromArrayBuffer(buf)).getImage(), width = image.getWidth(), height = image.getHeight();
  const bad = (m: string): never => { throw new Error(`${l.id}: ${m}`); };
  if (width !== l.width || height !== l.height) bad(`the file is ${width}×${height}, layers.json says ${l.width}×${l.height}`);
  const [ox, oy] = image.getOrigin(), [rx, ry] = image.getResolution();
  if ([rx, 0, ox, 0, ry, oy].some((v, i) => Math.abs(v - l.transform[i]) > 1e-3)) bad('the GeoTIFF transform differs from layers.json');
  const nd = l.nodata, own = image.getGDALNoData();
  if (own !== null && nd !== null && Math.fround(own) !== Math.fround(nd)) bad(`the file declares NoData ${own}, layers.json says ${nd}`);
  const shift = latticeOffset(l, target) ?? bad('not on the 20 m reference grid');
  const [data] = (await image.readRasters({ samples: [0] })) as unknown as [ArrayLike<number>];
  const empty = nd ?? own, f32 = empty === null ? NaN : Math.fround(empty), out = new Float32Array(target.width * target.height).fill(NaN);
  for (let r = 0; r < height; r++) {
    const R = r + shift[0];
    if (R < 0 || R >= target.height) continue;
    for (let c = 0; c < width; c++) {
      const C = c + shift[1], v = data[r * width + c];
      if (C >= 0 && C < target.width && v !== empty && v !== f32 && Number.isFinite(v)) out[R * target.width + C] = v;
    }
  }
  return out;
}
