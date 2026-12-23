import { useMemo, type ReactNode } from 'react';
import { EChart, type Option } from '@/charts/EChart';
import { base, INK, MUTED, refLine, TEAL, timeAxis, tipHead, tipRow, tooltip, valueAxis, zoomSlider } from '@/charts/theme';
import { LayerStats, nearestDate, useStudyMarks, withGaps } from '@/components/common';
import { CoverageLine, useMethods, windowText } from '@/components/contract';
import { LayerSelect, OpacitySlider } from '@/components/controls';
import { Panel, Unavailable } from '@/components/ui';
import { project, qaqc } from '@/config';
import { useData, useDate, useLayer, useStats } from '@/hooks/data';
import { useApp } from '@/hooks/store';
import { useTx } from '@/i18n';
import { LazyMap } from '@/maps/LazyMap';
import { Legend } from '@/maps/Legend';
import { day, daysBetween, isoDay, NONE, num } from '@/utils/format';
import { SERIES } from '@/utils/palette';
import { expandRain, totals } from '@/utils/rain';

function Kpi({ label, value, unit, sub, missing }: { label: string; value: string; unit?: string; sub: ReactNode; missing?: string }) {
  return (
    <div className="min-w-0 bg-panel px-3 py-2" data-testid="kpi">
      <div className="truncate text-[12.5px] text-muted" title={label}>{label}</div>
      <div className="num text-[1.35rem] leading-tight text-navy">{value}{unit && value !== NONE && <span className="ml-1 inline-block whitespace-nowrap text-[10px] text-muted sm:text-[11.5px]">{unit}</span>}</div>
      <div className="truncate text-[12px] text-muted">{value === NONE ? (missing ?? <Missing />) : sub}</div>
    </div>
  );
}
const Missing = () => <>{useTx()('Data unavailable', '자료 없음')}</>;

export default function Overview() {
  const tx = useTx(), d = useData(), date = useDate();
  const { layer: layerId, set, overlays, toggleOverlay } = useApp();
  const layer = useLayer(layerId), o = d.indices?.observations.find((x) => x.date === date);
  const ndvi = useStats('ndvi', date).stats?.mean ?? o?.ndvi, ndmi = useStats('ndmi', date).stats?.mean ?? o?.ndmi;
  const anomaly = useStats('ndvi_anomaly', date).stats?.mean, a = useStats('rusle_a', date).stats?.mean ?? o?.a;
  const cov = d.manifest.dates.find((x) => x.date === date)?.coveragePct, latest = d.manifest.latestValid;
  const fire = d.manifest.fireDate ?? project.wildfire.date, version = useMethods().find((m) => m.id === d.contract?.view.method);
  const basin = tx('Basin mean', '유역 평균'), unitA = d.manifest.layers.find((l) => l.id === 'rusle_a')?.unit ?? 't ha⁻¹ yr⁻¹';
  return (
    <>
      <h1 className="sr-only">{tx('Overview', '개요')}</h1>
      <div className="grid grid-cols-2 gap-px border border-line bg-line sm:grid-cols-4 2xl:grid-cols-8">
        <Kpi label={d.synthetic ? tx('Last demo date', '데모 마지막 날짜') : tx('Latest valid observation', '최근 유효 관측')} value={latest ?? NONE} sub={d.synthetic ? tx('Synthetic scene', '합성 장면') : project.satellite} />
        <Kpi label={tx('Days since wildfire', '산불 후 경과일')} value={date ? num(daysBetween(fire, date), 0, true) : NONE} sub={<>{tx('Wildfire Reference Date', '산불 기준일')} <span className="whitespace-nowrap">{fire}</span></>} />
        <Kpi label={tx('Mean NDVI', '평균 NDVI')} value={num(ndvi, 3)} sub={basin} />
        <Kpi label={tx('Mean NDMI', '평균 NDMI')} value={num(ndmi, 3)} sub={basin} />
        <Kpi label={tx('NDVI anomaly', 'NDVI 편차')} value={num(anomaly, 3, true)} sub={tx('vs. 2019–2024 same month', '2019–2024 동월 대비')} />
        <Kpi label={tx('Rainfall erosivity (R)', '강우침식능인자 (R)')} value={num(d.rasters.rValue(date, 'date'), 0)} unit={d.contract ? 'MJ mm ha⁻¹ h⁻¹' : 'MJ mm ha⁻¹ h⁻¹ yr⁻¹'} sub={windowText(d.rFactor, tx)} />
        <Kpi label={tx('Estimated soil loss (A)', '추정 토양유실량 (A)')} value={num(a, 1)} unit={unitA} sub={version ? version.label : tx('RUSLE, basin mean', 'RUSLE, 유역 평균')} missing={d.contract && !version ? tx('Default version pending', '기본 버전 미확정') : undefined} />
        <Kpi label={tx('Valid pixel coverage', '유효 픽셀 비율')} value={num(cov, 1)} unit="%" sub={`${tx('Minimum', '기준')} ${qaqc.minimumValidBasinCoveragePct}%`} />
      </div>

      <CoverageLine />
      <div className="grid gap-3 lg:grid-cols-[minmax(0,65fr)_minmax(0,35fr)]">
        <Panel flush title={`${tx(layer.title)}${layer.temporal === 'static' ? '' : ` · ${date}`}`} actions={<LayerSelect value={layer.id} onChange={(id) => set({ layer: id })} />}>
          <div className="flex h-full flex-col">
            <LazyMap layerId={layer.id} date={date} className="h-[26rem] grow lg:h-[33rem]" />
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-line px-3 py-2">
              <OpacitySlider />
              {([['boundary', 'Boundary', '유역 경계'], ['streams', 'Streams', '하천'], ['sites', 'Sites', '채취지점'], ['basemap', 'Base map', '배경지도']] as const).map(([k, en, ko]) => (
                <label key={k} className="flex items-center gap-1.5"><input type="checkbox" checked={overlays[k]} onChange={() => toggleOverlay(k)} />{tx(en, ko)}</label>
              ))}
            </div>
          </div>
        </Panel>
        <div className="flex min-w-0 flex-col gap-3">
          <Panel title={tx('Layer statistics', '레이어 통계')} sub={tx('Valid pixels inside the basin', '유역 내 유효 픽셀')}><LayerStats id={layer.id} date={date} /></Panel>
          <Panel className="flex-1" title={tx('Legend', '범례')}><Legend layer={layer} /></Panel>
        </div>
      </div>
      <Monitor />
    </>
  );
}

function Monitor() {
  const tx = useTx(), d = useData(), date = useDate(), set = useApp((s) => s.set), marks = useStudyMarks();
  const rows = useMemo(() => {
    const obs = d.indices?.observations ?? [], of = (k: 'ndvi' | 'ndmi' | 'nbr' | 'c' | 'a') => obs.filter((o) => typeof o[k] === 'number' && o.coverage >= d.minCoverage).map((o): [number, number] => [day(o.date), o[k]!]);
    // Package results come from their own layers, and only from the selected method version.
    const of2 = (id: string): [number, number][] => { const l = d.manifest.layers.find((x) => x.id === id); return Object.keys(l?.method ? (l.entries ?? {}) : {}).sort().flatMap((k) => { const v = l!.asset?.statistics?.[k]?.mean; return v === undefined ? [] : [[day(k), v] as [number, number]]; }); };
    const rain = d.rain ? totals(expandRain(d.rain).t0, expandRain(d.rain).mm, 'month') : (d.rainTotals?.monthly ?? []);
    return [
      { name: tx('Monthly rainfall (mm)', '월강수량 (mm)'), bar: true, digits: 1, data: rain.filter((m) => m.mm !== null).map((m): [number, number] => [day(`${m.key}-15`), m.mm!]) },
      { name: `R, ${windowText(d.rFactor, tx)} (MJ mm ha⁻¹ h⁻¹${d.contract ? '' : ' yr⁻¹'})`, digits: 0, data: Object.entries(d.rFactor?.byDate ?? {}).map(([k, v]): [number, number] => [day(k), v]).sort((p, q) => p[0] - q[0]) },
      { name: 'NDVI', digits: 3, data: of('ndvi') }, { name: 'NDMI', digits: 3, data: of('ndmi') }, { name: 'NBR', digits: 3, data: of('nbr') },
      { name: tx('C factor', 'C 인자'), digits: 3, data: d.contract ? of2('c_factor') : of('c') }, { name: `RUSLE A (${d.manifest.layers.find((l) => l.id === 'rusle_a')?.unit ?? 't ha⁻¹ yr⁻¹'})`, digits: 1, data: d.contract ? of2('rusle_a') : of('a') },
    ].filter((r) => r.data.length);
  }, [d, tx]);

  const H = 84, GAP = 34, TOP = 40;
  const option = useMemo<Option>(() => {
    const all = rows.flatMap((r) => r.data.map((p) => p[0])), lo = Math.min(...all), hi = Math.max(...all);
    return {
      ...base,
      tooltip: { ...tooltip, trigger: 'axis', axisPointer: { type: 'line', lineStyle: { color: MUTED } }, formatter: (ps: { seriesIndex: number; value: [number, number | null]; color: string }[]) => ps.length ? tipHead(isoDay(ps[0].value[0])) + ps.filter((p) => p.value[1] !== null).map((p) => tipRow(p.color, rows[p.seriesIndex].name, num(p.value[1], rows[p.seriesIndex].digits))).join('') : '' },
      axisPointer: { link: [{ xAxisIndex: 'all' }] },
      grid: rows.map((_, i) => ({ left: 58, right: 16, top: TOP + i * (H + GAP), height: H })),
      xAxis: rows.map((_, i) => timeAxis({ gridIndex: i, min: lo, max: hi, containShape: false, ...(i < rows.length - 1 ? { axisLabel: { show: false }, axisTick: { show: false } } : {}) })),
      yAxis: rows.map((r, i) => valueAxis(r.name, { gridIndex: i, splitNumber: 2, nameGap: i ? 10 : 24, scale: !r.bar, nameTextStyle: { color: INK, fontSize: 12, align: 'left', padding: [0, 0, 0, -48] } })),
      dataZoom: [zoomSlider({ xAxisIndex: rows.map((_, i) => i), startValue: Math.max(lo, day('2024-11-01')), endValue: hi })],
      series: rows.map((r, i) => ({
        type: r.bar ? 'bar' : 'line', name: r.name, xAxisIndex: i, yAxisIndex: i, data: r.bar || !d.contract ? r.data : withGaps(r.data), color: r.bar ? SERIES[0] : TEAL, barMaxWidth: 14, symbol: 'circle', symbolSize: 5, lineStyle: { width: 2 },
        markLine: { silent: true, symbol: 'none', animation: false, data: [...marks.map((m) => refLine(m.x, i ? '' : m.name)), ...(date ? [{ xAxis: day(date), lineStyle: { color: '#c4006b', type: 'solid', width: 1.5 }, label: { show: false } }] : [])] },
      })),
    };
  }, [rows, marks, date, d.contract]);
  return (
    <Panel title={tx('Linked time series', '연동 시계열')} sub={tx('Click a date to show it on the map. The solid line is the selected observation. Drag the lower bar for 2019–present.', '날짜를 클릭하면 지도가 바뀝니다. 실선은 선택한 관측일입니다. 하단 막대로 2019년 이후 전체 기간을 볼 수 있습니다.')}>
      {rows.length ? <EChart option={option} grids={rows.length} height={TOP + rows.length * (H + GAP) + 30} label={tx('Rainfall, erosivity, indices, C factor and soil loss on one time axis', '강수, 침식능, 지수, C 인자, 토양유실량 시계열')} onPick={(x) => { const n = nearestDate(d.manifest.dates, x); if (n) set({ date: n }); }} /> : <Unavailable />}
    </Panel>
  );
}
