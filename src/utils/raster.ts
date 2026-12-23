import type { Derive, GridSpec, Layer, LayerAsset, Manifest, RFactorFile } from '@/types/data';
import { lonLatToUtm, utmToLonLat } from './utm';
import { GridCache } from './gridCache';
import { describe } from './stats';

/** One value per cell, row-major from the north-west corner. NaN is NoData. */
export type Grid = Float32Array;

const littleEndian = new Uint8Array(new Uint16Array([1]).buffer)[0] === 1;

export async function gunzip(buf: ArrayBuffer): Promise<ArrayBuffer> {
  const b = new Uint8Array(buf, 0, Math.min(2, buf.byteLength));
  // A host may already have removed the compression, so test the magic number instead of assuming.
  if (b[0] !== 0x1f || b[1] !== 0x8b) return buf;
  return new Response(new Blob([buf]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
}

export function decodeGrid(buf: ArrayBuffer, asset: LayerAsset, cells: number): Grid {
  if (!littleEndian) throw new Error('Unsupported platform byte order');
  const raw = asset.dtype === 'uint8' ? new Uint8Array(buf) : asset.dtype === 'int16' ? new Int16Array(buf) : new Float32Array(buf);
  if (raw.length !== cells) throw new Error(`Grid has ${raw.length} cells, expected ${cells}`);
  const out = new Float32Array(cells), scale = asset.scale ?? 1, nd = asset.nodata;
  for (let i = 0; i < cells; i++) out[i] = raw[i] === nd ? NaN : raw[i] * scale;
  return out;
}

export function combine(a: Grid, b: Grid, f: (x: number, y: number) => number): Grid {
  if (a.length !== b.length) throw new Error('Grids do not share the same shape');
  const out = new Float32Array(a.length);
  for (let i = 0; i < a.length; i++) out[i] = Number.isNaN(a[i]) || Number.isNaN(b[i]) ? NaN : f(a[i], b[i]);
  return out;
}

export function soilLoss(r: number, k: Grid, ls: Grid, c: Grid, p: number): Grid {
  if (k.length !== c.length || ls.length !== c.length) throw new Error('Grids do not share the same shape');
  const out = new Float32Array(c.length);
  for (let i = 0; i < c.length; i++) out[i] = r * k[i] * ls[i] * c[i] * p;
  return out;
}

export function cellAt(grid: GridSpec, lon: number, lat: number): { row: number; col: number; index: number } | null {
  const [x, y] = lonLatToUtm(lon, lat);
  const col = Math.floor((x - grid.transform[2]) / grid.transform[0]), row = Math.floor((y - grid.transform[5]) / grid.transform[4]);
  return col < 0 || row < 0 || col >= grid.width || row >= grid.height ? null : { row, col, index: row * grid.width + col };
}

export function cellCentre(grid: GridSpec, index: number): { easting: number; northing: number; lon: number; lat: number } {
  const row = Math.floor(index / grid.width), col = index % grid.width;
  const easting = grid.transform[2] + grid.transform[0] * (col + 0.5), northing = grid.transform[5] + grid.transform[4] * (row + 0.5);
  const [lon, lat] = utmToLonLat(easting, northing);
  return { easting, northing, lon, lat };
}

/** Cells whose centre lies inside the polygon (lon/lat vertices), tested in the raster CRS. */
export function cellsInPolygon(grid: GridSpec, ring: [number, number][]): Uint8Array {
  const pts = ring.map(([a, b]) => lonLatToUtm(a, b));
  const out = new Uint8Array(grid.width * grid.height);
  for (let r = 0; r < grid.height; r++) {
    const y = grid.transform[5] + grid.transform[4] * (r + 0.5);
    const xs: number[] = [];
    for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
      const [x1, y1] = pts[i], [x2, y2] = pts[j];
      if (y1 > y !== y2 > y) xs.push(x1 + ((y - y1) / (y2 - y1)) * (x2 - x1));
    }
    xs.sort((a, b) => a - b);
    for (let k = 0; k + 1 < xs.length; k += 2)
      for (let c = 0; c < grid.width; c++) {
        const x = grid.transform[2] + grid.transform[0] * (c + 0.5);
        if (x >= xs[k] && x < xs[k + 1]) out[r * grid.width + c] = 1;
      }
  }
  return out;
}

export const pixelAreaHa = (g: GridSpec) => Math.abs(g.transform[0] * g.transform[4]) / 10000;

type Fetcher = (path: string, signal?: AbortSignal) => Promise<ArrayBuffer>;

/** Key of a layer's file for a date: the date itself, its month for a climatology, or 'static'. */
export const assetKey = (l: Pick<Layer, 'temporal'>, date: string) => (l.temporal === 'static' ? 'static' : l.temporal === 'monthly' && date.length > 2 ? date.slice(5, 7) : date);

/** Loads numeric grids and evaluates the derived layers declared in the manifest. */
export class RasterStore {
  private layers: Map<string, Layer>;

  /**
   * `readGrid` reads files whose asset dtype is 'external' and returns them on the reference grid.
   * Stores that show the same files (other series, other method version) share one cache; `scope`
   * separates the grids they calculate.
   */
  constructor(readonly manifest: Manifest, private rFactor: RFactorFile | null, private load: Fetcher, private readGrid?: (path: string, signal: AbortSignal) => Promise<Grid>, readonly cache = new GridCache(), private scope = '') {
    this.layers = new Map(manifest.layers.map((l) => [l.id, l]));
  }

  layer(id: string): Layer | undefined { return this.layers.get(id); }

  private ref(ref: string, date: string): [string, string] {
    const [id, at] = ref.split('@');
    return [id, at === 'month' ? date.slice(5, 7) : at === 'date' ? date : (this.manifest.conditions[at as 'PRE'] ?? '')];
  }

  private file(layer: Layer, date: string): string | undefined { return layer.asset?.files[assetKey(layer, date)]; }

  rValue(date: string, mode: 'date' | 'fixed'): number | null {
    return (mode === 'fixed' ? this.rFactor?.fixed?.value : this.rFactor?.byDate[date]) ?? null;
  }

  available(id: string, key: string): boolean {
    const l = this.layers.get(id);
    if (!l || !key) return false;
    if (this.file(l, key)) return true;
    const d = l.derive;
    if (!d || !this.manifest.grid) return false;
    const has = (ref: string) => this.available(...this.ref(ref, key));
    switch (d.op) {
      case 'copy': return has(d.a);
      case 'diff': case 'ratio': return has(d.a) && has(d.b);
      case 'hotspot': return has(d.a) && has(d.ref);
      case 'rusle': return this.available('c_factor', key) && this.available('k_factor', 'static') && this.available('ls_factor', 'static') && this.rValue(key, d.r) !== null;
      case 'r': return this.rValue(key, 'date') !== null && this.available('dem', 'static');
      case 'constant': return this.available('dem', 'static');
    }
  }

  private cacheKey(l: Layer | undefined, id: string, key: string): string {
    return (l && this.file(l, key)) || `${this.scope}#${id}@${l?.temporal === 'static' ? 'static' : key}`;
  }

  grid(id: string, key: string, signal?: AbortSignal): Promise<Grid> {
    return this.cache.get(this.cacheKey(this.layers.get(id), id, key), (s) => this.compute(id, key, s), signal);
  }

  /** The grid with every cell outside the basin set to NoData. Packages deliver a mask; the demo grids stop at the basin anyway. */
  inBasin(id: string, key: string, signal?: AbortSignal): Promise<Grid> {
    if (!this.available('basin_mask', 'static')) return this.grid(id, key, signal);
    return this.cache.get(`${this.cacheKey(this.layers.get(id), id, key)}#basin`, async (s) => combine(...(await Promise.all([this.grid(id, key, s), this.grid('basin_mask', 'static', s)])), (v, m) => (m === 1 ? v : NaN)), signal);
  }

  /** Value of one cell on many dates. A few files at a time, and no more once the signal is aborted. */
  async sample(id: string, dates: string[], index: number, signal?: AbortSignal, progress?: (done: number) => void): Promise<number[]> {
    const out = new Array<number>(dates.length), queue = dates.map((_, i) => i);
    let done = 0;
    await Promise.all(Array.from({ length: 4 }, async () => {
      for (let i = queue.shift(); i !== undefined; i = queue.shift()) { out[i] = (await this.grid(id, dates[i], signal))[index]; progress?.(++done); }
    }));
    return out;
  }

  /** Frees the grids of a layer that is no longer shown. */
  release(id: string, keep?: string): void {
    const l = this.layers.get(id), files = new Set(Object.entries(l?.asset?.files ?? {}).filter(([k]) => k !== keep && k !== 'static').map(([, f]) => f));
    this.cache.release((k) => files.has(k.replace(/#basin$/, '')));
  }

  private async compute(id: string, key: string, signal: AbortSignal): Promise<Grid> {
    const l = this.layers.get(id), g = this.manifest.grid;
    if (!l || !g || !this.available(id, key)) throw new Error(`${id} is not available for ${key}`);
    const file = this.file(l, key);
    if (file && l.asset?.dtype === 'external') return this.readGrid!(file, signal);
    if (file && l.asset) return decodeGrid(await gunzip(await this.load(file, signal)), l.asset, g.width * g.height);
    return this.derive(l.derive!, key, signal);
  }

  private async derive(d: Derive, date: string, signal: AbortSignal): Promise<Grid> {
    const get = (ref: string) => this.grid(...this.ref(ref, date), signal);
    switch (d.op) {
      case 'copy': return (await get(d.a)).slice();
      case 'diff': return combine(...(await Promise.all([get(d.a), get(d.b)])), (x, y) => x - y);
      case 'ratio': return combine(...(await Promise.all([get(d.a), get(d.b)])), (x, y) => (y > 0 ? x / y : NaN));
      case 'hotspot': {
        const [a, ref] = await Promise.all([get(d.a), get(d.ref)]);
        const limit = describe(ref)?.p95 ?? NaN;
        return a.map((x) => (Number.isNaN(x) ? NaN : x >= limit ? 1 : 0));
      }
      case 'rusle': return this.soilLoss(this.rValue(date, d.r)!, date, signal);
      case 'r': return this.uniform(this.rValue(date, 'date')!, signal);
      case 'constant': return this.uniform(this.rFactor?.p ?? 1, signal);
    }
  }

  private async uniform(v: number, signal: AbortSignal): Promise<Grid> {
    return (await this.grid('dem', 'static', signal)).map((x) => (Number.isNaN(x) ? NaN : v));
  }

  async soilLoss(r: number, cDate: string, signal?: AbortSignal): Promise<Grid> {
    const [k, ls, c] = await Promise.all([this.grid('k_factor', 'static', signal), this.grid('ls_factor', 'static', signal), this.grid('c_factor', cDate, signal)]);
    return soilLoss(r, k, ls, c, this.rFactor?.p ?? 1);
  }
}
