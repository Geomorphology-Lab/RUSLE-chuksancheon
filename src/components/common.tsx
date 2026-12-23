import { useCallback, useMemo } from 'react';
import { Loading, Unavailable } from '@/components/ui';
import { StatsTable } from '@/components/StatsTable';
import { useData, useGrid, useLayer, useStats } from '@/hooks/data';
import { useTx } from '@/i18n';
import { saveCsv } from '@/utils/download';
import { DAY, day, num } from '@/utils/format';
import { assetKey, pixelAreaHa } from '@/utils/raster';

/** CSV export that carries the data status in the file name and the first lines. */
export function useCsv() {
  const data = useData();
  return useCallback((name: string, header: string[], rows: (string | number | null | undefined)[][], notes: string[] = []) => {
    const status = data.synthetic ? 'DEMO DATA: synthetic values, not observations' : data.mode === 'private' ? 'Unpublished research data' : 'Production data';
    saveCsv(`${data.synthetic ? 'DEMO_' : ''}${name}.csv`, header, rows, [status, data.manifest.title, ...notes]);
  }, [data]);
}

export function LayerStats({ id, date }: { id: string; date: string }) {
  const tx = useTx();
  const { manifest } = useData();
  const layer = useLayer(id), { stats, source, loading } = useStats(id, date);
  if (loading) return <Loading />;
  if (layer.kind === 'rgb' || (layer.entries && !layer.asset?.files[assetKey(layer, date)] && layer.entries[assetKey(layer, date)] && !stats)) return <Unavailable reason={tx('This is a display image without values, so there are no statistics.', '값이 없는 표시용 영상이라 통계를 계산하지 않습니다.')} />;
  if (!stats) return <Unavailable reason={layer.unavailableReason ?? tx('No values for this layer and date.', '이 레이어와 날짜의 값이 없습니다.')} />;
  if (layer.kind === 'categorical') return <ClassShares id={id} date={date} />;
  return (
    <>
      <StatsTable s={stats} layer={layer} areaHa={stats.n && manifest.grid ? stats.n * pixelAreaHa(manifest.grid) : null} />
      {source === 'package' && <p className="mt-1 text-[12px] text-muted">{tx('Statistics as delivered with the data package.', '데이터 패키지에 포함된 통계입니다.')}</p>}
    </>
  );
}

export function useClassAreas(id: string, date: string, mask?: Uint8Array) {
  const { manifest } = useData(), layer = useLayer(id);
  const { data } = useGrid(id, date, !mask);
  return useMemo(() => {
    if (!data || !manifest.grid) return null;
    const count = new Map<number, number>();
    let n = 0;
    for (let i = 0; i < data.length; i++) if (!Number.isNaN(data[i]) && (!mask || mask[i])) { count.set(data[i], (count.get(data[i]) ?? 0) + 1); n++; }
    const ha = pixelAreaHa(manifest.grid), known = layer.classes ?? [];
    const ids = [...known.map((c) => c.id), ...[...count.keys()].filter((k) => !known.some((c) => c.id === k)).sort((a, b) => a - b)];
    return ids.map((k) => { const c = known.find((x) => x.id === k); return { id: k, en: c?.en ?? String(k), ko: c?.ko ?? String(k), color: c?.color ?? '#8a97a0', n: count.get(k) ?? 0, ha: (count.get(k) ?? 0) * ha, pct: n ? (100 * (count.get(k) ?? 0)) / n : 0 }; });
  }, [data, manifest.grid, layer, mask]);
}

export function ClassShares({ id, date, mask }: { id: string; date: string; mask?: Uint8Array }) {
  const tx = useTx(), rows = useClassAreas(id, date, mask);
  if (!rows) return <Unavailable />;
  return (
    <table className="data-table text-[13px]">
      <thead><tr><th>{tx('Class', '등급')}</th><th className="!text-right">{tx('Area (ha)', '면적 (ha)')}</th><th className="!text-right">%</th></tr></thead>
      <tbody>{rows.map((r) => <tr key={r.id}><td><span className="mr-2 inline-block size-3 border border-ink/25 align-[-1px]" style={{ background: r.color }} />{tx(r)}</td><td className="n">{num(r.ha, 1)}</td><td className="n">{num(r.pct, 1)}</td></tr>)}</tbody>
    </table>
  );
}

/** Study dates drawn as reference lines on time charts. */
export function useStudyMarks(): { x: number; name: string }[] {
  const { manifest } = useData();
  return useMemo(() => (['PRE', 'POST', 'AFTER'] as const).flatMap((k) => { const d = manifest.conditions[k]; return d ? [{ x: day(d), name: k }] : []; }),
  [manifest]);
}

/** Inserts an empty point where two observations are more than `days` apart, so a line never bridges a missing scene. */
export function withGaps(points: [number, number | null][], days = 62): [number, number | null][] {
  return points.flatMap((p, i) => (i && p[0] - points[i - 1][0] > days * DAY ? [[points[i - 1][0] + DAY, null] as [number, null], p] : [p]));
}

/** Observation date nearest to a clicked time. */
export function nearestDate(dates: { date: string }[], x: number): string | null {
  let best: string | null = null, gap = Infinity;
  for (const { date } of dates) { const g = Math.abs(day(date) - x); if (g < gap) { gap = g; best = date; } }
  return best;
}
