import { useMemo, useState } from 'react';
import { EChart, type Option } from '@/charts/EChart';
import { base, legend, MUTED, padStart, refLine, TEAL, timeAxis, tipHead, tipRow, tooltip, valueAxis, zoomSlider } from '@/charts/theme';
import { nearestDate, useCsv, useStudyMarks, withGaps } from '@/components/common';
import { qualityModeText } from '@/components/contract';
import { DateSlider, IndexPicker } from '@/components/controls';
import { CsvButton, Loading, Note, PageHead, Panel, Segmented, Unavailable } from '@/components/ui';
import { methods, qaqc } from '@/config';
import { useData, useDate, useGrid, useLayer, useTable } from '@/hooks/data';
import { useApp } from '@/hooks/store';
import { useTx } from '@/i18n';
import { LazyMap } from '@/maps/LazyMap';
import { Legend } from '@/maps/Legend';
import type { IndexKey } from '@/types/data';
import { day, isoDay, num } from '@/utils/format';
import { paint, SERIES, SEVERITY_LINE } from '@/utils/palette';

const INDICES = ['ndvi', 'ndmi', 'nbr'] as const;

export default function Vegetation() {
  const tx = useTx(), date = useDate(), [index, setIndex] = useState<IndexKey>('ndvi');
  const anomaly = useLayer(`${index}_anomaly`), deficit = useLayer('cumulative_deficit');
  const d = useData();
  return (
    <>
      <PageHead title={tx('Vegetation Recovery', '식생 회복')} sub={tx('Spectral trajectories since 2019, compared with the 2019–2024 median of the same month.', '2019년 이후 분광지수 변화를 2019–2024년 동월 중앙값과 비교합니다.')}>
        <IndexPicker value={index} onChange={setIndex} options={INDICES} />
      </PageHead>
      <Note>{tx('A spectral index that returns to its baseline shows greener or wetter canopy cover. It does not show that species composition, soil or ecosystem function has recovered.', '분광지수가 기준값에 도달한 것은 피복의 녹색도나 수분이 돌아왔다는 뜻이며, 종 구성·토양·생태계 기능의 회복을 의미하지 않습니다.')}</Note>
      <Trajectory index={index} />
      <Groups index={index} />
      <div className="grid gap-3 xl:grid-cols-2">
        <Panel flush title={`${tx(anomaly.title)} · ${date}`} sub={tx('Difference from the same-month median', '동월 중앙값과의 차이')}>
          <LazyMap layerId={anomaly.id} date={date} className="h-[24rem]" />
          <div className="space-y-2 border-t border-line p-3"><DateSlider /><Legend layer={anomaly} /></div>
        </Panel>
        <Panel title={tx('Anomaly maps by observation', '관측일별 편차 지도')} sub={tx('One colour scale for every date', '모든 날짜에 같은 색상 범위 적용')}>
          <div className="grid max-h-[30rem] grid-cols-3 gap-2 overflow-y-auto sm:grid-cols-4">{d.manifest.dates.filter((x) => x.valid && d.rasters.available(anomaly.id, x.date)).map((x) => <Thumb key={x.date} id={anomaly.id} date={x.date} />)}</div>
        </Panel>
      </div>
      <div className="grid gap-3 xl:grid-cols-2">
        <Panel title={tx('Cumulative vegetation deficit', '누적 식생 결손')} sub={d.synthetic ? tx('Demo definition: time integral of negative NDVI anomalies', '데모 정의: 음의 NDVI 편차의 시간 적분') : undefined}>
          {d.rasters.available(deficit.id, date) ? <><LazyMap layerId={deficit.id} date={date} className="h-[22rem]" /><Legend className="mt-2" layer={deficit} /></>
            : <Unavailable reason={deficit.unavailableReason ?? (methods.cumulative_deficit.verified ? tx('No map for this date.', '이 날짜의 지도가 없습니다.') : tx('The definition used in the study has not been confirmed.', '기존 연구의 산정 정의가 확인되지 않았습니다.'))} />}
        </Panel>
        <Coverage />
      </div>
    </>
  );
}

function Thumb({ id, date }: { id: string; date: string }) {
  const tx = useTx(), d = useData(), layer = useLayer(id), ready = layer.asset?.images?.[date], g = useGrid(ready ? null : id, date), selected = useDate() === date, set = useApp((s) => s.set), spec = d.manifest.grid;
  const url = useMemo(() => (g.data && spec ? paint(g.data, spec.width, spec.height, layer).toDataURL() : ready ? d.base + ready.file : null), [g.data, spec, layer, ready, d.base]);
  return (
    <button type="button" onClick={() => set({ date })} aria-pressed={selected} className={`border p-1 text-center hover:border-muted ${selected ? 'border-teal outline outline-1 outline-teal' : 'border-line'}`}>
      {url ? <img src={url} loading="lazy" alt="" className="mx-auto h-20 w-full object-contain [image-rendering:pixelated]" /> : <span className="flex h-20 items-center justify-center text-[12px] text-muted">{g.loading ? '…' : tx('No data', '자료 없음')}</span>}
      <span className="num text-[11.5px]">{date}</span>
    </button>
  );
}

function Trajectory({ index }: { index: IndexKey }) {
  const tx = useTx(), d = useData(), date = useDate(), set = useApp((s) => s.set), marks = useStudyMarks(), csv = useCsv();
  const obs = useMemo(() => (d.indices?.observations ?? []).filter((o) => o[index] !== null), [d, index]);
  const clim = d.indices?.climatology?.[index];
  const hasIqr = !!clim?.p25.some((v) => v !== null);
  const option = useMemo<Option>(() => {
    const good = obs.filter((o) => o.coverage >= d.minCoverage), months: number[] = [];
    if (obs.length) for (let y = +obs[0].date.slice(0, 4), m = +obs[0].date.slice(5, 7) - 1; Date.UTC(y, m, 15) <= day(obs.at(-1)!.date) + 31 * 864e5; m++) months.push(Date.UTC(y, m, 15));
    const cl = (k: 'p25' | 'median' | 'p75') => months.map((t) => [t, clim?.[k][new Date(t).getUTCMonth()] ?? null]);
    const names = { iqr: tx('Baseline interquartile range', '기준 사분위 범위'), med: tx('Baseline monthly median', '기준 월 중앙값'), obs: tx('Observation, basin mean', '관측값 (유역 평균)'), monthly: tx('Monthly median of observations', '관측값의 월 중앙값') };
    const by = new Map<number, number[]>();
    for (const o of good) { const t = day(`${o.date.slice(0, 7)}-15`); by.set(t, [...(by.get(t) ?? []), o[index]!]); }
    // A month without a usable observation stays empty; the line does not bridge it.
    const monthly = months.map((t) => { const v = by.get(t); if (!v) return [t, null]; const s = v.sort((a, b) => a - b), h = s.length >> 1; return [t, s.length % 2 ? s[h] : (s[h - 1] + s[h]) / 2]; });
    const survey = [...new Set((d.survey?.records ?? []).map((r) => r.date))];
    const lo = clim?.p25 ?? [], hi = clim?.p75 ?? [];
    return {
      ...base, legend: legend({ data: [names.obs, names.monthly, names.med, ...(hasIqr ? [names.iqr] : [])] }),
      grid: { left: 50, right: 20, top: 62, bottom: 52 }, xAxis: timeAxis(), yAxis: valueAxis(index.toUpperCase()),
      dataZoom: [zoomSlider()],
      tooltip: { ...tooltip, trigger: 'axis', formatter: (ps: { seriesName: string; value: [number, number | null]; color: string }[]) => tipHead(isoDay(ps[0].value[0])) + ps.filter((p) => p.value[1] !== null && p.seriesName !== 'floor' && p.seriesName !== names.iqr).map((p) => tipRow(p.color, p.seriesName, num(p.value[1], 3))).join('') },
      series: [
        ...(hasIqr ? [
          { type: 'line', name: 'floor', stack: 'iqr', data: cl('p25'), symbol: 'none', lineStyle: { opacity: 0 }, silent: true },
          { type: 'line', name: names.iqr, stack: 'iqr', data: months.map((t) => { const m = new Date(t).getUTCMonth(); return [t, lo[m] !== null && hi[m] !== null ? hi[m]! - lo[m]! : null]; }), symbol: 'none', lineStyle: { opacity: 0 }, areaStyle: { color: '#93a5b1', opacity: 0.35 }, color: '#93a5b1', silent: true },
        ] : []),
        { type: 'line', name: names.med, data: cl('median'), symbol: 'none', color: MUTED, lineStyle: { width: 1.5, type: 'dashed' } },
        { type: 'line', name: names.monthly, data: monthly, symbol: 'none', color: TEAL, lineStyle: { width: 2 } },
        {
          type: 'scatter', name: names.obs, data: good.map((o) => [day(o.date), o[index]]), color: SERIES[0], symbolSize: 6, itemStyle: { borderColor: '#fff', borderWidth: 1 },
          markLine: { silent: true, symbol: 'none', data: [...marks.map((m) => refLine(m.x, m.name)), ...survey.map((s) => ({ xAxis: day(s), lineStyle: { color: SERIES[6], type: 'dotted', width: 1.2 }, label: { show: false } })), ...(date ? [{ xAxis: day(date), lineStyle: { color: '#c4006b', type: 'solid', width: 1.5 }, label: { show: false } }] : [])] },
        },
      ],
    };
  }, [obs, clim, hasIqr, index, marks, date, d, tx]);
  return (
    <Panel title={`${index.toUpperCase()} ${tx('trajectory', '시계열')}, ${obs[0]?.date.slice(0, 4) ?? 2019}–${obs.at(-1)?.date.slice(0, 7) ?? ''}`} sub={tx(d.contract ? `${qualityModeText(d.contract.view.quality, tx)}. Months without a usable scene stay empty.` : `Observations with at least ${qaqc.minimumValidBasinCoveragePct}% valid basin area. Dotted lines mark field surveys.`, d.contract ? `${qualityModeText(d.contract.view.quality, tx)}. 사용 가능한 장면이 없는 달은 비워 둡니다.` : `유역 유효면적 ${qaqc.minimumValidBasinCoveragePct}% 이상 관측만 표시. 점선(보라)은 현장조사일입니다.`)}
      actions={<CsvButton disabled={!obs.length} onClick={() => csv(`${index}_timeseries`, ['date', 'valid_coverage_pct', index], obs.map((o) => [o.date, o.coverage, o[index]]))} />}>
      {obs.length ? <EChart option={option} height={340} label={`${index.toUpperCase()} ${tx('time series', '시계열')}`} onPick={(x) => { const n = nearestDate(d.manifest.dates, x); if (n) set({ date: n }); }} /> : <Unavailable />}
      {clim && !hasIqr && <p className="text-[12.5px] text-muted">{tx('The interquartile range is not part of the delivered data.', '전달된 자료에 사분위 범위가 없습니다.')}</p>}
    </Panel>
  );
}

function Groups({ index }: { index: IndexKey }) {
  const tx = useTx(), { data: g, loading } = useTable('groups'), marks = useStudyMarks(), csv = useCsv();
  const keys = Object.keys(g?.groupings ?? {}), [pick, setPick] = useState('severity'), [anomaly, setAnomaly] = useState<'value' | 'anomaly'>('anomaly');
  const key = keys.includes(pick) ? pick : keys[0], field = anomaly === 'anomaly' ? `${index}_anomaly` : index;
  const grouping = key ? g!.groupings[key] : null;
  const shown = useMemo(() => grouping?.classes.filter((c) => c.values[field]?.some((v) => v !== null)).sort((a, b) => b.pixels - a.pixels).slice(0, 8).sort((a, b) => a.id - b.id) ?? [], [grouping, field]);
  const left = (grouping?.classes.filter((c) => c.values[field]?.some((v) => v !== null)).length ?? 0) - shown.length;
  const option = useMemo<Option>(() => ({
    ...base, legend: legend(), grid: { left: 50, right: 20, top: 58, bottom: 28 }, xAxis: timeAxis(padStart), yAxis: valueAxis(anomaly === 'anomaly' ? `Δ${index.toUpperCase()}` : index.toUpperCase()),
    tooltip: { ...tooltip, trigger: 'axis', formatter: (ps: { seriesName: string; value: [number, number | null]; color: string }[]) => tipHead(isoDay(ps[0].value[0])) + ps.filter((p) => p.value[1] !== null).map((p) => tipRow(p.color, p.seriesName, num(p.value[1], 3, anomaly === 'anomaly'))).join('') },
    series: shown.map((c, i) => ({
      type: 'line', name: tx(c), color: key === 'severity' ? (SEVERITY_LINE[c.id] ?? SERIES[i]) : SERIES[i], symbol: 'circle', symbolSize: 5, lineStyle: { width: 2 }, connectNulls: false,
      data: withGaps(g!.dates.map((x, j): [number, number | null] => [day(x), c.values[field][j]]).filter((p) => p[1] !== null)),
      ...(i ? {} : { markLine: { silent: true, symbol: 'none', data: [...marks.map((m) => refLine(m.x, m.name)), ...(anomaly === 'anomaly' ? [{ yAxis: 0, lineStyle: { color: MUTED, width: 1 }, label: { show: false } }] : [])] } }),
    })),
  }), [shown, g, field, marks, index, anomaly, key, tx]);
  if (!grouping) return <Panel title={tx('Trajectories by group', '집단별 회복 궤적')}>{loading ? <Loading /> : <Unavailable />}</Panel>;
  return (
    <Panel title={tx('Trajectories by group', '집단별 회복 궤적')} sub={tx('Mean of the valid pixels in each class. Severity stays fixed to the April 2025 map.', '등급별 유효 픽셀 평균. 피해등급은 2025년 4월 지도에 고정됩니다.')}
      actions={<>
        <Segmented label={tx('Group by', '집단 기준')} value={key} onChange={setPick} options={keys.map((k) => ({ value: k, label: tx(g!.groupings[k].title) }))} />
        <Segmented label={tx('Quantity', '표시 값')} value={anomaly} onChange={setAnomaly} options={[{ value: 'anomaly', label: tx('Anomaly', '편차') }, { value: 'value', label: tx('Value', '원값') }]} />
        <CsvButton onClick={() => csv(`${field}_by_${key}`, ['date', ...shown.map((c) => c.en)], g!.dates.map((x, i) => [x, ...shown.map((c) => c.values[field][i])]))} />
      </>}>
      {shown.length ? <EChart option={option} height={330} label={`${field} ${tx('by', '–')} ${tx(grouping.title)}`} /> : <Unavailable />}
      {left > 0 && <p className="text-[12.5px] text-muted">{tx(`The 8 largest classes are drawn; ${left} smaller ones are left out.`, `면적이 큰 8개 등급만 표시하며 ${left}개는 생략했습니다.`)}</p>}
    </Panel>
  );
}

function Coverage() {
  const tx = useTx(), d = useData(), view = d.contract?.view, min = view?.quality === 'strict' ? qaqc.strictValidBasinCoveragePct : qaqc.minimumValidBasinCoveragePct;
  // Packages list every scene, so the rejected ones are shown as well.
  const obs = useMemo(() => (d.contract ? d.contract.scenes.filter((s) => s.series === d.contract!.view.series).map((s) => ({ date: s.date, coverage: s.coverage ?? 0, ok: d.contract!.view.quality === 'strict' ? s.strict : s.research })) : d.indices?.observations.map((o) => ({ date: o.date, coverage: o.coverage, ok: o.coverage >= min }))), [d, min]);
  const option = useMemo<Option>(() => ({
    ...base, legend: legend(), grid: { left: 44, right: 14, top: 58, bottom: 50 }, xAxis: timeAxis(), yAxis: valueAxis(tx('Valid basin area (%)', '유효 유역면적 (%)'), { min: 0, max: 100, scale: false }),
    dataZoom: [zoomSlider()],
    tooltip: { ...tooltip, trigger: 'item', formatter: (p: { value: [number, number]; seriesName: string; color: string }) => tipHead(isoDay(p.value[0])) + tipRow(p.color, p.seriesName, `${num(p.value[1], 1)}%`) },
    series: [[tx('Used', '사용'), TEAL, true], [tx('Excluded', '제외'), '#a9b5bd', false]].map(([name, color, ok], i) => ({
      type: 'scatter', name, color, symbolSize: 6, data: (obs ?? []).filter((o) => o.ok === ok).map((o) => [day(o.date), o.coverage]),
      ...(i ? {} : { markLine: { silent: true, symbol: 'none', data: [{ yAxis: min, lineStyle: { color: MUTED, type: 'dashed' }, label: { show: false } }] } }),
    })),
  }), [obs, min, tx]);
  return <Panel title={tx('Valid pixels per observation', '관측일별 유효 픽셀 비율')} sub={tx(`Dashed line: ${min}% minimum`, `점선: 최소 기준 ${min}%`)}>{!d.indices && !d.contract ? <Unavailable /> : obs ? <EChart option={option} height={330} label={tx('Valid pixel share per observation', '관측일별 유효 픽셀 비율')} /> : <Loading />}</Panel>;
}
