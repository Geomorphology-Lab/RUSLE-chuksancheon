import { useMemo, useState } from 'react';
import { EChart, type Option } from '@/charts/EChart';
import { AXIS, base, below, legend, MUTED, refLine, TEAL, timeAxis, tipHead, tipRow, tooltip, valueAxis, zoomSlider } from '@/charts/theme';
import { useCsv, useStudyMarks } from '@/components/common';
import { CoverageLine, windowText } from '@/components/contract';
import { CsvButton, Field, KeyValue, Loading, PageHead, Panel, Segmented, Unavailable } from '@/components/ui';
import { project } from '@/config';
import { useAsync, useData, useTable } from '@/hooks/data';
import { useTx } from '@/i18n';
import type { Dataset } from '@/services/data';
import type { RainTotal } from '@/types/data';
import { DAY, day, num } from '@/utils/format';
import { SERIES } from '@/utils/palette';
import { expandRain, rollingSum, totals } from '@/utils/rain';
import { spearman } from '@/utils/stats';

type Res = 'hour' | '24h' | '7d' | '30d' | 'month' | 'year';
type Point = [number, number | null];
const HOUR = 3600000, WINDOW = { '24h': 1, '7d': 7, '30d': 30 } as const;
const stamp = (t: number, res: Res) => new Date(t).toISOString().slice(0, res === 'year' ? 4 : res === 'month' ? 7 : 16).replace('T', ' ');

/** Trailing sums at the end of each day (or hour). Windows with missing reports stay empty. */
function build(d: Dataset, daily: RainTotal[]): Partial<Record<Res, Point[]>> {
  if (d.rain) {
    const { t0, mm } = expandRain(d.rain), val = (v: number) => (Number.isNaN(v) ? null : Math.round(v * 10) / 10);
    const roll = (days: number): Point[] => { const r = rollingSum(mm, days * 24), out: Point[] = []; for (let i = 23; i < r.length; i += 24) out.push([t0 + (i + 1) * HOUR, val(r[i])]); return out; };
    const sum = (by: 'month' | 'year') => totals(t0, mm, by).map((x): Point => [day(`${x.key}${by === 'year' ? '-07' : ''}-15`), x.mm]);
    return { hour: Array.from(mm, (v, i): Point => [t0 + i * HOUR, val(v)]), '24h': roll(1), '7d': roll(7), '30d': roll(30), month: sum('month'), year: sum('year') };
  }
  const monthly = d.rainTotals?.monthly ?? [], out: Partial<Record<Res, Point[]>> = {};
  if (daily.length) {
    const map = new Map(daily.map((x) => [day(x.key), x.mm])), first = day(daily[0].key), last = day(daily.at(-1)!.key), days = Math.round((last - first) / DAY) + 1;
    const mm = Float32Array.from({ length: days }, (_, i) => map.get(first + i * DAY) ?? NaN);
    for (const k of ['24h', '7d', '30d'] as const) out[k] = Array.from(rollingSum(mm, WINDOW[k]), (v, i): Point => [first + (i + 1) * DAY, Number.isNaN(v) ? null : Math.round(v * 10) / 10]);
  }
  // Package days are drawn on their own date.
  if (d.contract && daily.length) out['24h'] = daily.map((x) => [day(x.key), x.mm]);
  const months = monthly.filter((m) => m.mm !== null);
  if (months.length) {
    out.month = months.map((m) => [day(`${m.key}-15`), m.mm]);
    const years = new Map<string, number>();
    for (const m of months) years.set(m.key.slice(0, 4), (years.get(m.key.slice(0, 4)) ?? 0) + m.mm!);
    out.year = d.rainTotals?.annual?.length ? d.rainTotals.annual.map((y) => [day(`${y.key}-07-15`), y.mm]) : [...years].map(([y, v]) => [day(`${y}-07-15`), v]);
  }
  return out;
}

export default function Meteorology() {
  const tx = useTx(), d = useData(), csv = useCsv(), marks = useStudyMarks();
  const daily = useTable('daily'), [pick, setPick] = useState<Res>('month'), years = useMemo(() => d.contract?.hourlyYears ?? [], [d]), [year, setYear] = useState<number | null>(null);
  // Hourly files hold one year each and are read only when the hourly view is open.
  const hourly = useAsync(pick === 'hour' && years.length ? `${d.key}|hour|${year ?? years[0]}` : null, () => d.lazy.hourly(year ?? years[0]));
  const series = useMemo(() => { const s = build(d, daily.data ?? []); if (years.length) s.hour = (hourly.data?.rows ?? []).map(([t, mm]): Point => [Date.parse(`${t.length === 13 ? `${t}:00` : t}Z`), mm]); return s; }, [d, daily.data, hourly.data, years]), res = series[pick] ? pick : ((Object.keys(series) as Res[])[0] ?? 'month');
  const labels: Record<Res, string> = { hour: tx('Hourly', '시간'), '24h': d.contract ? tx('Daily', '일') : '24 h', '7d': tx('7 days', '7일'), '30d': tx('30 days', '30일'), month: tx('Monthly', '월'), year: tx('Annual', '연') };
  const station = d.rain?.station ?? project.weatherStation;
  const option = useMemo<Option>(() => {
    const bar = res === 'month' || res === 'year', data = series[res] ?? [], end = data.at(-1)?.[0] ?? 0;
    return {
      ...base, grid: { left: 52, right: 20, top: 48, bottom: 52 }, xAxis: timeAxis(), yAxis: valueAxis(tx('Rainfall (mm)', '강수량 (mm)'), { scale: false }),
      dataZoom: [zoomSlider({ startValue: res === 'hour' ? end - 60 * DAY : res === 'month' || res === 'year' ? data[0]?.[0] : end - 730 * DAY, endValue: end, labelFormatter: (v: number) => stamp(v, 'month') }), { type: 'inside', zoomOnMouseWheel: 'ctrl' }],
      tooltip: { ...tooltip, trigger: 'axis', formatter: (p: { value: Point }[]) => tipHead(d.contract && res === '24h' ? stamp(p[0].value[0], 'hour').slice(0, 10) : stamp(p[0].value[0], res)) + tipRow(SERIES[0], labels[res], `${num(p[0].value[1], 1)} mm`) },
      series: [{ type: bar ? 'bar' : 'line', data, color: SERIES[0], barMaxWidth: 24, symbol: 'none', sampling: 'max', lineStyle: { width: 1.5 }, areaStyle: bar ? undefined : { opacity: 0.15 }, markLine: { silent: true, symbol: 'none', data: marks.map((m) => refLine(m.x, m.name)) } }],
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [series, res, marks, tx]);
  const lastOf = (k: Res) => series[k]?.findLast((p) => p[1] !== null);
  return (
    <>
      <PageHead title={tx('Meteorology', '기상')} sub={d.synthetic ? tx('Synthetic hourly rainfall. No weather station is connected.', '합성 시간 강수입니다. 기상 관측소와 연결되어 있지 않습니다.') : tx(`Rainfall and erosivity at ${station.network} ${station.id}. Times are Korean Standard Time.`, `${station.network} ${station.id} 지점의 강수와 강우침식능. 시각은 한국표준시입니다.`)} />
      <div className="grid gap-3 xl:grid-cols-[minmax(0,1fr)_17rem]">
        <Panel title={tx('Rainfall', '강수량')} sub={pick in WINDOW ? tx('Trailing sum. Windows with missing reports are left empty.', '이동 누적값. 결측이 포함된 구간은 비워 둡니다.') : undefined}
          actions={<><Segmented<Res> label={tx('Resolution', '시간 단위')} value={res} onChange={setPick} options={(Object.keys(labels) as Res[]).map((k) => ({ value: k, label: labels[k], disabled: !series[k] }))} />
            <CsvButton disabled={!series[res]} onClick={() => csv(`rainfall_${res}`, ['time_kst', 'rain_mm'], series[res]!.map((p) => [stamp(p[0], res), p[1]]), d.contract ? ['Times are interval starts in KST. Sums of the observed minutes; missing minutes are not filled.'] : [])} /></>}>
          {res === 'hour' && years.length > 0 && <div className="mb-2"><Field label={tx('Year', '연도')}><select className="control num" value={year ?? years[0]} onChange={(e) => setYear(+e.target.value)} data-testid="hour-year">{years.map((y) => <option key={y}>{y}</option>)}</select></Field></div>}
          {hourly.loading || (res in WINDOW && daily.loading) ? <Loading className="min-h-80" /> : series[res]?.length ? <EChart key={`${res}${hourly.data?.year ?? ''}`} option={option} height={320} label={`${tx('Rainfall', '강수량')} ${labels[res]}`} /> : <Unavailable />}
        </Panel>
        <Panel title={tx('Latest record', '최근 기록')}>
          {lastOf('24h') ? <KeyValue rows={[[tx('Record ends', '기록 종료'), d.manifest.coverage?.rainLast?.replace('T', ' ').slice(0, 16) ?? stamp(series['24h']!.at(-1)![0], 'hour')], ...(['24h', '7d', '30d', 'month', 'year'] as const).map((k): [string, string, string] => [k === 'month' ? tx('Month to date', '이번 달 누계') : k === 'year' ? tx('Year to date', '올해 누계') : labels[k], num(lastOf(k)?.[1], 1), 'mm'])]} /> : <Unavailable />}
        </Panel>
      </div>
      {d.contract && <CoverageLine />}
      <Erosivity />
      <div className="grid gap-3 xl:grid-cols-2"><Events /><RainNdmi rain30={series['30d']} /></div>
    </>
  );
}

function Erosivity() {
  const tx = useTx(), d = useData(), r = d.rFactor, marks = useStudyMarks(), csv = useCsv(), m = useMemo(() => r?.monthly ?? [], [r]);
  const rolling = useMemo(() => r?.rolling ?? [], [r]);
  const byDate = useMemo(() => Object.entries(r?.byDate ?? {}).filter(([k]) => !d.contract || d.manifest.dates.some((x) => x.date === k)).sort(([a], [b]) => a.localeCompare(b)), [r, d]);
  const option = useMemo<Option>(() => {
    const names = [tx('Monthly erosivity', '월 강우침식능'), rolling.length ? windowText(r, tx) : tx('Rolling 12-month sum', '12개월 이동 합계'), rolling.length ? tx('At the image dates', '영상 관측일') : tx('R applied at each image date', '영상 시점별 적용 R')];
    const parts = [m.length > 0, m.some((x) => x.rolling12 !== null) || byDate.length > 0], n = parts.filter(Boolean).length;
    return {
      ...base, legend: legend(), axisPointer: { link: [{ xAxisIndex: 'all' }] },
      grid: Array.from({ length: n }, (_, i) => ({ left: 62, right: 20, top: 62 + i * 180, height: 115 })),
      xAxis: Array.from({ length: n }, (_, i) => timeAxis({ gridIndex: i, containShape: false, min: m.length ? day(`${m[0].month}-01`) : undefined, max: m.length ? day(`${m.at(-1)!.month}-28`) : undefined })),
      yAxis: Array.from({ length: n }, (_, i) => valueAxis(parts[0] && i === 0 ? 'EI (MJ mm ha⁻¹ h⁻¹)' : rolling.length ? 'R (MJ mm ha⁻¹ h⁻¹)' : 'R (MJ mm ha⁻¹ h⁻¹ yr⁻¹)', { gridIndex: i, scale: false, splitNumber: 3 })),
      tooltip: { ...tooltip, trigger: 'axis', formatter: (ps: { seriesName: string; value: Point; color: string }[]) => tipHead(stamp(ps[0].value[0], 'month')) + ps.filter((p) => p.value[1] !== null).map((p) => tipRow(p.color, p.seriesName, num(p.value[1], 0))).join('') },
      series: [
        ...(parts[0] ? [{ type: 'bar', name: names[0], color: SERIES[0], barMaxWidth: 12, data: m.map((x) => [day(`${x.month}-15`), x.r]), markLine: { silent: true, symbol: 'none', data: marks.map((k) => refLine(k.x, k.name)) } }] : []),
        ...(m.some((x) => x.rolling12 !== null) ? [{ type: 'line', name: names[1], xAxisIndex: n - 1, yAxisIndex: n - 1, color: TEAL, symbol: 'none', lineStyle: { width: 2 }, data: m.map((x) => [day(`${x.month}-28`), x.rolling12]) }] : []),
        ...(rolling.length ? [{ type: 'line', name: names[1], xAxisIndex: n - 1, yAxisIndex: n - 1, color: TEAL, symbol: 'none', lineStyle: { width: 2 }, data: rolling.map((x) => [day(x.date), x.r]) }] : []),
        ...(byDate.length ? [{ type: 'scatter', name: names[2], xAxisIndex: n - 1, yAxisIndex: n - 1, color: SERIES[1], symbolSize: 8, itemStyle: { borderColor: '#fff', borderWidth: 1.5 }, data: byDate.map(([k, v]) => [day(k), v]) }] : []),
      ],
    };
  }, [m, byDate, rolling, marks, r, tx]);
  const n = (m.length ? 1 : 0) + (m.some((x) => x.rolling12 !== null) || byDate.length ? 1 : 0);
  return (
    <Panel title={tx('Rainfall erosivity', '강우침식능')} sub={r?.method ?? undefined} actions={<CsvButton disabled={!m.length} onClick={() => csv('erosivity_monthly', ['month', 'erosivity', 'rolling_12_month_R'], m.map((x) => [x.month, x.r, x.rolling12]))} />}>
      {n ? <EChart option={option} grids={n} height={42 + n * 180} label={tx('Monthly erosivity and rolling 12-month R', '월 강우침식능과 12개월 이동 R')} /> : <Unavailable reason={tx('Erosivity needs 1-minute rainfall or an archived event table. Hourly totals are not enough for I30.', '강우침식능에는 1분 강수 또는 보관된 강우사상 자료가 필요합니다. 시간 강수로는 I30을 계산할 수 없습니다.')} />}
    </Panel>
  );
}

function Events() {
  const tx = useTx(), { data: f, loading } = useTable('events'), [only, setOnly] = useState(false), csv = useCsv(), [by, setBy] = useState<'start' | 'totalMm' | 'erosivity'>('erosivity');
  const rows = useMemo(() => (f?.events ?? []).filter((e) => !only || e.erosive).sort((a, b) => (by === 'start' ? b.start.localeCompare(a.start) : (b[by] ?? -1) - (a[by] ?? -1))), [f, by, only]), i30 = rows.some((e) => typeof e.i30 === 'number');
  return (
    <Panel flush title={tx('Rainfall events', '강우사상')} sub={f?.method ?? undefined} actions={<>
      <Segmented label={tx('Sort', '정렬')} value={by} onChange={setBy} options={[{ value: 'erosivity', label: tx('Erosivity', '침식능') }, { value: 'totalMm', label: tx('Amount', '강수량') }, { value: 'start', label: tx('Newest', '최신') }]} />
      {f?.events.some((e) => e.erosive !== undefined) && <label className="flex items-center gap-1.5"><input type="checkbox" checked={only} onChange={() => setOnly(!only)} />{tx('Erosive only', '침식성 사상만')}</label>}
      <CsvButton disabled={!rows.length} onClick={() => csv('rain_events', ['start_kst', 'end_kst', 'duration_h', 'total_mm', i30 ? 'i30_mm_h' : 'max_hourly_mm', 'erosivity'], rows.map((e) => [e.start, e.end, e.durationH, e.totalMm, i30 ? e.i30 : e.maxHourlyMm, e.erosivity]))} /></>}>
      {loading ? <Loading /> : !rows.length ? <Unavailable /> : (
        <><div className="max-h-[22rem] overflow-auto"><table className="data-table text-[13px]" data-testid="events">
          <thead><tr><th>{tx('Start', '시작')}</th><th className="!text-right">{tx('Hours', '지속(h)')}</th><th className="!text-right">mm</th><th className="!text-right">{i30 ? 'I30 (mm h⁻¹)' : tx('Max. hourly (mm)', '최대 시우량 (mm)')}</th><th className="!text-right">EI</th></tr></thead>
          <tbody>{rows.slice(0, 200).map((e) => <tr key={e.start}><td className="num">{e.start.replace('T', ' ')}</td><td className="n">{num(e.durationH, 0)}</td><td className="n">{num(e.totalMm, 1)}</td><td className="n">{num(i30 ? e.i30 : e.maxHourlyMm, 1)}</td><td className="n">{num(e.erosivity, 0)}</td></tr>)}</tbody>
        </table></div>{rows.length > 200 && <p className="px-3 py-1.5 text-[12.5px] text-muted">{tx(`First 200 of ${rows.length} events. The CSV has all of them.`, `전체 ${rows.length}건 중 200건 표시. CSV에는 모두 포함됩니다.`)}</p>}</>
      )}
    </Panel>
  );
}

function RainNdmi({ rain30 }: { rain30?: Point[] }) {
  const tx = useTx(), d = useData(), csv = useCsv();
  const pairs = useMemo(() => {
    if (!rain30) return [];
    const at = new Map(rain30.map(([t, v]) => [Math.floor(t / DAY) * DAY, v])), fire = day(d.manifest.fireDate ?? project.wildfire.date);
    // Rain of the 30 complete days before the image day
    return (d.indices?.observations ?? []).flatMap((o) => { const v = at.get(day(o.date)); return o.ndmi !== null && o.coverage >= d.minCoverage && typeof v === 'number' ? [{ date: o.date, rain: v, ndmi: o.ndmi, after: day(o.date) >= fire }] : []; });
  }, [rain30, d]);
  const option = useMemo<Option>(() => ({
    ...base, legend: legend(), grid: { left: 52, right: 20, top: 58, bottom: 44 }, xAxis: { ...valueAxis('', { scale: false, axisLine: { show: true, lineStyle: { color: AXIS } } }), ...below(tx('Rainfall in the preceding 30 days (mm)', '직전 30일 강수량 (mm)')) }, yAxis: valueAxis(tx('Mean NDMI', '평균 NDMI')),
    tooltip: { ...tooltip, trigger: 'item', formatter: (p: { value: [number, number, string]; color: string }) => tipHead(p.value[2]) + tipRow(undefined, tx('Rainfall', '강수량'), `${num(p.value[0], 1)} mm`) + tipRow(undefined, 'NDMI', num(p.value[1], 3)) },
    series: [[tx('Before the wildfire', '산불 이전'), MUTED, false], [tx('After the wildfire', '산불 이후'), SERIES[1], true]].map(([name, color, after]) => ({ type: 'scatter', name, color, symbolSize: 7, itemStyle: { opacity: 0.75 }, data: pairs.filter((p) => p.after === after).map((p) => [p.rain, p.ndmi, p.date]) })),
  }), [pairs, tx]);
  const rho = (after: boolean) => { const s = pairs.filter((p) => p.after === after); return `ρ = ${num(spearman(s.map((p) => p.rain), s.map((p) => p.ndmi)), 2)} (n = ${s.length})`; };
  return (
    <Panel title={tx('Antecedent rainfall and NDMI', '선행강수와 NDMI')} sub={tx('Descriptive only. Both follow the seasons, so this does not show a causal effect.', '기술적 비교입니다. 두 변수 모두 계절성을 따르므로 인과관계를 뜻하지 않습니다.')} actions={<CsvButton disabled={!pairs.length} onClick={() => csv('rain30d_ndmi', ['date', 'rain_30d_mm', 'ndmi'], pairs.map((p) => [p.date, p.rain, p.ndmi]))} />}>
      {pairs.length ? <><EChart option={option} height={300} label={tx('Preceding 30-day rainfall against mean NDMI', '직전 30일 강수량과 평균 NDMI')} /><p className="text-[12.5px] text-muted">Spearman: {tx('before', '이전')} {rho(false)}, {tx('after', '이후')} {rho(true)}</p></> : <Unavailable />}
    </Panel>
  );
}
