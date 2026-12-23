export interface Stats {
  n: number; mean: number; median: number; sd: number; min: number; max: number; p10: number; p90: number; p95: number; q1: number; q3: number; sum: number;
}

/** Linear-interpolated quantile of an ascending array (same definition as numpy.percentile). */
export function quantile(sorted: ArrayLike<number>, q: number): number {
  if (!sorted.length) return NaN;
  const i = (sorted.length - 1) * q, lo = Math.floor(i), hi = Math.ceil(i);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (i - lo);
}

/** Statistics of the finite values only. NoData is NaN and never counts as 0. */
export function describe(values: ArrayLike<number>, include?: (i: number) => boolean): Stats | null {
  const v: number[] = [];
  for (let i = 0; i < values.length; i++) if (Number.isFinite(values[i]) && (!include || include(i))) v.push(values[i]);
  if (!v.length) return null;
  const s = Float64Array.from(v).sort();
  let sum = 0;
  for (const x of s) sum += x;
  const mean = sum / s.length;
  let ss = 0;
  for (const x of s) ss += (x - mean) ** 2;
  return {
    n: s.length, mean, sum, sd: s.length > 1 ? Math.sqrt(ss / (s.length - 1)) : NaN, min: s[0], max: s[s.length - 1],
    median: quantile(s, 0.5), q1: quantile(s, 0.25), q3: quantile(s, 0.75), p10: quantile(s, 0.1), p90: quantile(s, 0.9), p95: quantile(s, 0.95),
  };
}

/** True where every input is finite. Use before comparing dates. */
export function commonMask(...grids: ArrayLike<number>[]): Uint8Array {
  const out = new Uint8Array(grids[0].length).fill(1);
  for (const g of grids) {
    if (g.length !== out.length) throw new Error('Grids do not share the same shape');
    for (let i = 0; i < out.length; i++) if (!Number.isFinite(g[i])) out[i] = 0;
  }
  return out;
}

function ranks(v: number[]): number[] {
  const order = v.map((_, i) => i).sort((a, b) => v[a] - v[b]);
  const out = new Array<number>(v.length);
  for (let i = 0; i < order.length;) {
    let j = i;
    while (j + 1 < order.length && v[order[j + 1]] === v[order[i]]) j++;
    for (let k = i; k <= j; k++) out[order[k]] = (i + j) / 2;
    i = j + 1;
  }
  return out;
}

/** Spearman coefficient, descriptive only. No p-value: pixels are spatially autocorrelated. */
export function spearman(x: number[], y: number[]): number {
  if (x.length < 3) return NaN;
  const a = ranks(x), b = ranks(y), m = (x.length - 1) / 2;
  let ab = 0, aa = 0, bb = 0;
  for (let i = 0; i < a.length; i++) { ab += (a[i] - m) * (b[i] - m); aa += (a[i] - m) ** 2; bb += (b[i] - m) ** 2; }
  return aa && bb ? ab / Math.sqrt(aa * bb) : NaN;
}
