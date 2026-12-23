import type { GridSpec } from '@/types/data';
import { gunzip, type Grid } from '@/utils/raster';
import type { ContractLayer } from './types';

export type SourceGrid = Pick<GridSpec, 'transform' | 'width' | 'height'>;
type Raw = { data: ArrayLike<number>; width: number; height: number; transform?: number[]; nodata?: number | null };

export function sourceGrid(l: ContractLayer): SourceGrid | null {
  return l.transform && l.transform.length >= 6 && l.width && l.height ? { transform: toAffine(l.transform), width: l.width, height: l.height } : null;
}

/** Accepts [a, b, c, d, e, f] (rasterio) and [c, a, b, f, d, e] (GDAL). */
export function toAffine(t: number[]): GridSpec['transform'] {
  const [p, q, r, s, u, v] = t;
  return (Math.abs(p) > 1000 && q > 0 && v < 0 ? [q, r, p, u, v, s] : [p, q, r, s, u, v]) as GridSpec['transform'];
}

/** Whole-cell shift from `from` to `to`, or null when the grids are not on the same lattice. Nothing is ever resampled. */
export function latticeOffset(from: SourceGrid, to: SourceGrid): [number, number] | null {
  const [a, b, c, d, e, f] = from.transform, [A, B, C, D, E, F] = to.transform;
  if (a !== A || e !== E || b || d || B || D) return null;
  const col = (c - C) / A, row = (f - F) / E;
  return Math.abs(col - Math.round(col)) < 1e-6 && Math.abs(row - Math.round(row)) < 1e-6 ? [Math.round(row), Math.round(col)] : null;
}

const ARRAYS: Record<string, { new (b: ArrayBuffer): ArrayLike<number>; BYTES_PER_ELEMENT: number }> = {
  uint8: Uint8Array, int8: Int8Array, uint16: Uint16Array, int16: Int16Array, uint32: Uint32Array, int32: Int32Array, float32: Float32Array, float64: Float64Array,
};
const NPY: Record<string, string> = { u1: 'uint8', i1: 'int8', u2: 'uint16', i2: 'int16', u4: 'uint32', i4: 'int32', f4: 'float32', f8: 'float64', b1: 'uint8' };

export function typed(buf: ArrayBuffer, dtype: string, bigEndian = false): ArrayLike<number> {
  const T = ARRAYS[dtype.toLowerCase()];
  if (!T) throw new Error(`Unsupported dtype ${dtype}`);
  if (!bigEndian || T.BYTES_PER_ELEMENT === 1) return new T(buf);
  const b = new Uint8Array(buf.slice(0)), k = T.BYTES_PER_ELEMENT;
  for (let i = 0; i < b.length; i += k) b.subarray(i, i + k).reverse();
  return new T(b.buffer);
}

export function readNpy(buf: ArrayBuffer): Raw {
  const v = new DataView(buf), long = v.getUint8(6) >= 2, size = long ? v.getUint32(8, true) : v.getUint16(8, true), at = long ? 12 : 10;
  const head = new TextDecoder('latin1').decode(new Uint8Array(buf, at, size));
  const descr = /'descr':\s*'([<>|=])(\w+)'/.exec(head), shape = /'shape':\s*\(([^)]*)\)/.exec(head)?.[1].split(',').map((s) => s.trim()).filter(Boolean).map(Number);
  if (!descr || shape?.length !== 2 || /'fortran_order':\s*True/.test(head)) throw new Error('Unsupported .npy layout; expected a two-dimensional C-order array');
  return { data: typed(buf.slice(at + size), NPY[descr[2]] ?? descr[2], descr[1] === '>'), height: shape[0], width: shape[1] };
}

async function readTiff(buf: ArrayBuffer): Promise<Raw> {
  const { fromArrayBuffer } = await import('geotiff');
  const image = await (await fromArrayBuffer(buf)).getImage(), [data] = (await image.readRasters({ samples: [0] })) as unknown as [ArrayLike<number>];
  const [ox, oy] = image.getOrigin(), [rx, ry] = image.getResolution();
  return { data, width: image.getWidth(), height: image.getHeight(), transform: [rx, 0, ox, 0, ry, oy], nodata: image.getGDALNoData() };
}

/** Values of one layer on the reference grid. NoData, and cells the source does not cover, are NaN. */
export async function readValues(l: ContractLayer, target: SourceGrid, load: (path: string) => Promise<ArrayBuffer>, sidecar: (path: string) => Promise<Partial<ContractLayer & { byte_order: string }> | null>): Promise<Grid> {
  const url = l.values_url!, file = await load(url), name = url.replace(/\.gz$/i, '').toLowerCase();
  const buf = await gunzip(file);
  let raw: Raw, meta: Partial<ContractLayer & { byte_order: string }> = l;
  if (/\.tiff?$/.test(name)) raw = await readTiff(buf);
  else if (name.endsWith('.npy')) raw = readNpy(buf);
  else {
    if (!l.dtype) meta = { ...(await sidecar(`${url}.json`)), ...Object.fromEntries(Object.entries(l).filter(([, v]) => v !== null && v !== undefined)) };
    raw = { data: typed(buf, meta.dtype ?? 'float32', /big|>/.test(meta.byte_order ?? '')), width: meta.width!, height: meta.height! };
  }
  const declared = sourceGrid(l);
  if (declared && (declared.width !== raw.width || declared.height !== raw.height)) throw new Error(`${l.id}: file is ${raw.width}×${raw.height}, layers.json says ${declared.width}×${declared.height}`);
  if (raw.data.length !== raw.width * raw.height) throw new Error(`${l.id}: ${raw.data.length} cells, expected ${raw.width * raw.height}`);
  if (declared && raw.transform && raw.transform.some((v, i) => Math.abs(v - declared.transform[i]) > 1e-3)) throw new Error(`${l.id}: the GeoTIFF transform differs from layers.json`);
  const from = declared ?? (raw.transform ? { transform: raw.transform as GridSpec['transform'], width: raw.width, height: raw.height } : null);
  const shift = from && latticeOffset(from, target);
  if (!shift) throw new Error(`${l.id}: not on the 20 m reference grid`);

  const declaredNoData = meta.nodata ?? raw.nodata, nd = declaredNoData === null || declaredNoData === undefined || declaredNoData === '' ? NaN : Number(declaredNoData);
  const f32 = Math.fround(nd), scale = meta.scale ?? 1, offset = meta.offset ?? 0, out = new Float32Array(target.width * target.height).fill(NaN);
  for (let r = 0; r < raw.height; r++) {
    const R = r + shift[0];
    if (R < 0 || R >= target.height) continue;
    for (let c = 0; c < raw.width; c++) {
      const C = c + shift[1], v = raw.data[r * raw.width + c];
      if (C >= 0 && C < target.width && v !== nd && v !== f32) out[R * target.width + C] = Number.isFinite(v) ? v * scale + offset : NaN;
    }
  }
  return out;
}
