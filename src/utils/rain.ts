import type { RainFile } from '@/types/data';

const HOUR = 3600000;

/** Hourly mm on a complete index; NaN marks hours without a report. Times are local clock time stored as UTC. */
export function expandRain(f: RainFile): { t0: number; mm: Float32Array } {
  const mm = new Float32Array(f.hours);
  for (const [h, v] of f.wet) mm[h] = v;
  for (const [a, b] of f.missing) mm.fill(NaN, a, b);
  return { t0: Date.parse(`${f.start}Z`), mm };
}

/** Trailing sum over `window` hours. A window with a missing hour, or one that starts before the record, is NaN. */
export function rollingSum(mm: Float32Array, window: number): Float32Array {
  const out = new Float32Array(mm.length).fill(NaN);
  let sum = 0, gaps = 0;
  for (let i = 0; i < mm.length; i++) {
    if (Number.isNaN(mm[i])) gaps++; else sum += mm[i];
    if (i >= window) { const o = mm[i - window]; if (Number.isNaN(o)) gaps--; else sum -= o; }
    if (i >= window - 1 && gaps === 0) out[i] = Math.max(0, sum);
  }
  return out;
}

export interface Total { key: string; mm: number | null; completeness: number }

/** Totals of reported hours by day, month or year, with the share of the full period that was reported. */
export function totals(t0: number, mm: Float32Array, by: 'day' | 'month' | 'year'): Total[] {
  const len = by === 'day' ? 10 : by === 'month' ? 7 : 4;
  const out: { key: string; sum: number; n: number }[] = [];
  for (let i = 0; i < mm.length; i += 24 - (new Date(t0 + i * HOUR).getUTCHours())) {
    const key = new Date(t0 + i * HOUR).toISOString().slice(0, len);
    let cur = out[out.length - 1];
    if (cur?.key !== key) out.push((cur = { key, sum: 0, n: 0 }));
    const end = Math.min(mm.length, i + 24 - new Date(t0 + i * HOUR).getUTCHours());
    for (let j = i; j < end; j++) if (!Number.isNaN(mm[j])) { cur.sum += mm[j]; cur.n++; }
  }
  return out.map(({ key, sum, n }) => {
    const y = +key.slice(0, 4), m = +key.slice(5, 7);
    const hours = by === 'day' ? 24 : by === 'month' ? new Date(Date.UTC(y, m, 0)).getUTCDate() * 24 : (Date.UTC(y + 1, 0) - Date.UTC(y, 0)) / HOUR;
    return { key, mm: n ? Math.round(sum * 10) / 10 : null, completeness: (100 * n) / hours };
  });
}
