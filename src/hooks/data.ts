import { createContext, useContext, useEffect, useMemo, useState } from 'react';
import type { loadDataset } from '@/services/data';
import type { Layer } from '@/types/data';
import type { LazyTables } from '@/services/provider';
import { assetKey, type Grid } from '@/utils/raster';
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

/** Runs `fn` when `key` changes. Results of an earlier key are never returned, and its work is cancelled. A null key means nothing to load. */
export function useAsync<T>(key: string | null, fn: (signal: AbortSignal) => Promise<T>): Async<T> {
  const [state, setState] = useState<{ key: string; data?: T; error?: string } | null>(null);
  useEffect(() => {
    if (key === null) return;
    const c = new AbortController();
    fn(c.signal).then(
      (data) => { if (!c.signal.aborted) setState({ key, data }); },
      (e: unknown) => { if (!c.signal.aborted) setState({ key, error: e instanceof Error ? e.message : String(e) }); },
    );
    return () => c.abort();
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

/** `basin` leaves out the cells outside the watershed. Satellite scenes cover the whole grid, so statistics need it. */
export function useGrid(id: string | null, date: string, basin = false): Async<Grid> {
  const d = useData();
  const ok = id !== null && d.rasters.available(id, date);
  return useAsync(ok ? `${d.key}|${id}|${date}|${basin}` : null, (s) => (basin ? d.rasters.inBasin(id!, date, s) : d.rasters.grid(id!, date, s)));
}

export function useGrids(ids: [string, string][]): Async<Grid[]> {
  const d = useData();
  const ok = ids.length > 0 && ids.every(([a, b]) => d.rasters.available(a, b));
  return useAsync(ok ? `${d.key}|${ids.join('|')}` : null, (s) => Promise.all(ids.map(([a, b]) => d.rasters.inBasin(a, b, s))));
}

/** A larger table, loaded the first time a page needs it. */
export function useTable<K extends 'daily' | 'events' | 'groups' | 'scenarios' | 'analysis'>(name: K): Async<Awaited<ReturnType<LazyTables[K]>>> {
  const d = useData();
  return useAsync(`${d.key}|${name}`, () => d.lazy[name]() as Promise<Awaited<ReturnType<LazyTables[K]>>>);
}

/** Basin statistics: those delivered with the package when there are any, otherwise from the numeric grid. */
export function useStats(id: string, date: string): { stats: Partial<Stats> | null; source: 'grid' | 'package'; loading: boolean } {
  const layer = useData().manifest.layers.find((l) => l.id === id), given = layer?.kind === 'continuous' ? layer.asset?.statistics?.[assetKey(layer, date)] : undefined;
  const g = useGrid(layer && !given && layer.kind !== 'rgb' && layer.kind !== 'vector' ? id : null, date, true);
  return useMemo(() => (given ? { stats: given as Partial<Stats>, source: 'package', loading: false } : { stats: g.data ? describe(g.data) : null, source: 'grid', loading: g.loading }), [g.data, g.loading, given]);
}
