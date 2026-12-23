import { createContext, useContext, useEffect, useMemo, useState } from 'react';
import type { loadDataset } from '@/services/data';
import type { Layer } from '@/types/data';
import { numOf } from '@/services/contract/fields';
import type { Grid } from '@/utils/raster';
import { describe, type Stats } from '@/utils/stats';
import { useApp } from './store';

export type LoadedDataset = Awaited<ReturnType<typeof loadDataset>>;
export const DataContext = createContext<LoadedDataset | null>(null);

export function useData(): LoadedDataset {
  const d = useContext(DataContext);
  if (!d) throw new Error('Dataset is not loaded');
  return d;
}

export interface Async<T> { data?: T; error?: string; loading: boolean }

/** Runs `fn` when `key` changes. Results of an earlier key are never returned. A null key means nothing to load. */
export function useAsync<T>(key: string | null, fn: () => Promise<T>): Async<T> {
  const [state, setState] = useState<{ key: string; data?: T; error?: string } | null>(null);
  useEffect(() => {
    if (key === null) return;
    let live = true;
    fn().then(
      (data) => { if (live) setState({ key, data }); },
      (e: unknown) => { if (live) setState({ key, error: e instanceof Error ? e.message : String(e) }); },
    );
    return () => { live = false; };
    // `key` identifies everything `fn` depends on.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  if (key === null || state?.key !== key) return { loading: key !== null };
  return { data: state.data, error: state.error, loading: false };
}

/** Selected date, or the latest valid observation when nothing (or an unknown date) is selected. */
export function useDate(): string {
  const { manifest } = useData();
  const date = useApp((s) => s.date);
  return manifest.dates.some((d) => d.date === date) ? date! : (manifest.latestValid ?? '');
}

export function useLayer(id: string): Layer {
  const { manifest } = useData();
  return useMemo(() => manifest.layers.find((l) => l.id === id) ?? manifest.layers.find((l) => l.id === 'ndvi')!, [manifest, id]);
}

export function useGrid(id: string | null, date: string): Async<Grid> {
  const d = useData();
  const ok = id !== null && d.rasters.available(id, date);
  return useAsync(ok ? `${d.mode}|${id}|${date}` : null, () => d.rasters.grid(id!, date));
}

export function useGrids(ids: [string, string][]): Async<Grid[]> {
  const d = useData();
  const ok = ids.length > 0 && ids.every(([a, b]) => d.rasters.available(a, b));
  return useAsync(ok ? `${d.mode}|${ids.join('|')}` : null, () => Promise.all(ids.map(([a, b]) => d.rasters.grid(a, b))));
}

/** Basin statistics from the numeric grid, or from the package when it only delivered an image. */
export function useStats(id: string, date: string): { stats: Partial<Stats> | null; source: 'grid' | 'package'; loading: boolean } {
  const layer = useData().manifest.layers.find((l) => l.id === id);
  const g = useGrid(layer && layer.kind !== 'rgb' && layer.kind !== 'vector' ? id : null, date);
  return useMemo(() => {
    if (g.data) return { stats: describe(g.data), source: 'grid', loading: false };
    const s = layer?.asset?.statistics?.[layer.temporal === 'static' ? 'static' : date];
    if (!s) return { stats: null, source: 'grid', loading: g.loading };
    const v = Object.fromEntries((['n', 'mean', 'median', 'sd', 'min', 'max', 'p90', 'p95'] as const).flatMap((k) => { const x = numOf(s, k); return x === null ? [] : [[k, x]]; }));
    return { stats: v as Partial<Stats>, source: 'package', loading: false };
  }, [g.data, g.loading, layer, date]);
}
