import { useMemo, useState } from 'react';
import { EChart, type Option } from '@/charts/EChart';
import { base, legend, MUTED, padStart, refLine, timeAxis, tipHead, tipRow, tooltip, valueAxis } from '@/charts/theme';
import { useCsv, useStudyMarks, withGaps } from '@/components/common';
import { LayerSelect } from '@/components/controls';
import { CsvButton, Note, PageHead, Panel, Segmented, Unavailable } from '@/components/ui';
import { useData, useDate, useLayer } from '@/hooks/data';
import { MAX_SITES, useApp } from '@/hooks/store';
import { useSites } from '@/hooks/sites';
import { useTx } from '@/i18n';
import { LazyMap } from '@/maps/LazyMap';
import { Legend } from '@/maps/Legend';
import { displayValue } from '@/maps/value';
import type { Site } from '@/types/data';
import { day, isoDay, NONE, num } from '@/utils/format';
import { SERIES } from '@/utils/palette';

const STATIC = ['dem', 'slope', 'aspect', 'tpi', 'solar', 'dist_stream', 'forest_type', 'dnbr_corrected', 'burn_severity', 'k_factor', 'ls_factor'];
const DATED = ['ndvi', 'ndmi', 'nbr', 'c_factor', 'rusle_a', 'cumulative_deficit'];
const MICROBE: Record<string, [string, string]> = { ASV_richness: ['ASV richness', 'ASV 풍부도'], Shannon_log2: ['Shannon (log₂)', 'Shannon (log₂)'], Faith_PD: ["Faith's PD", 'Faith PD'], bacteriaShannon: ['Bacteria, Shannon', '세균 Shannon'], fungiShannon: ['Fungi, Shannon', '균류 Shannon'], bacteriaChao1: ['Bacteria, Chao1', '세균 Chao1'], sampledOn: ['Sampled on', '채취일'] };

export default function Sites() {
  const tx = useTx(), d = useData(), date = useDate(), { layer: layerId, set } = useApp(), layer = useLayer(layerId), { ids, picked, toggle: toggleSite } = useSites();
  const all = d.sites?.sites;
  const shown = picked.flatMap((id) => all?.find((s) => s.id === id) ?? []);
  const color = (s: Site) => SERIES[(all ?? []).indexOf(s) % SERIES.length];
  return (
    <>
      <PageHead title={tx('Sampling Sites', '채취지점')} sub={d.synthetic ? tx('Invented sites. Names, positions and values are synthetic.', '지점 이름, 위치, 값은 모두 가상입니다.') : tx('Profiles and comparison of the WF1–WF10 sites.', 'WF1–WF10 지점의 속성과 시계열을 비교합니다.')} />
      <div className="flex flex-wrap gap-1.5" role="group" aria-label={tx('Sites to compare', '비교할 지점')} data-testid="site-picker">
        {ids.map((id) => <button key={id} type="button" className={`btn ${picked.includes(id) ? '!border-navy !bg-navy !text-white' : ''}`} aria-pressed={picked.includes(id)} disabled={!all?.some((s) => s.id === id) || (!picked.includes(id) && picked.length >= MAX_SITES)} onClick={() => toggleSite(id)}>{id}</button>)}
        <span className="self-center text-[12.5px] text-muted">{tx(`Up to ${MAX_SITES} sites`, `최대 ${MAX_SITES}개 지점`)}</span>
      </div>
      {!all ? (
        <Panel title={tx('Site profiles', '지점 속성')}><Unavailable reason={tx('This data source contains no site records. Exact coordinates and microbial data are managed separately and are not published without approval.', '현재 자료에 지점 기록이 없습니다. 정확한 좌표와 미생물 자료는 별도로 관리하며 승인 없이 공개하지 않습니다.')} /></Panel>
      ) : (
        <>
          {d.sites!.coordinatePolicy !== 'exact' && <Note>{d.sites!.coordinatePolicy === 'hidden' ? tx('Site positions are not published.', '지점 위치는 공개하지 않습니다.') : tx('Site positions are generalised to a coarse grid.', '지점 위치는 대략적인 격자로 일반화되었습니다.')}</Note>}
          <div className="grid gap-3 xl:grid-cols-[minmax(0,45fr)_minmax(0,55fr)]">
            <Panel flush title={tx('Site map', '지점 지도')} sub={d.sites!.coordinatePolicy === 'exact' ? tx('Zoomed to the selected sites', '선택 지점으로 확대') : undefined} actions={<LayerSelect value={layer.id} onChange={(id) => set({ layer: id })} />}>
              <LazyMap layerId={layer.id} date={date} fit="sites" className="h-[25rem]" /><div className="border-t border-line p-3"><Legend layer={layer} /></div>
            </Panel>
            <SiteSeries sites={shown} color={color} />
          </div>
          <Comparison sites={shown} date={date} />
          <Photos sites={shown} />
        </>
      )}
    </>
  );
}

function SiteSeries({ sites, color }: { sites: Site[]; color: (s: Site) => string }) {
  const tx = useTx(), d = useData(), marks = useStudyMarks(), csv = useCsv(), [key, setKey] = useState('ndvi'), layer = d.manifest.layers.find((l) => l.id === key)!;
  const keys = DATED.filter((k) => (d.sites?.sites ?? []).some((s) => Object.values(s.series[k] ?? {}).some((v) => v !== null))), single = sites.length === 1 ? sites[0].baseline[key] : undefined;
  const dates = useMemo(() => [...new Set(sites.flatMap((s) => Object.keys(s.series[key] ?? {})))].sort(), [sites, key]);
  const option = useMemo<Option>(() => ({
    ...base, legend: legend(), grid: { left: 52, right: 20, top: 58, bottom: 28 }, xAxis: timeAxis(padStart), yAxis: valueAxis(layer.unit && layer.unit !== '–' ? layer.unit : tx(layer.title)),
    tooltip: { ...tooltip, trigger: 'axis', formatter: (ps: { seriesName: string; value: [number, number | null]; color: string }[]) => tipHead(isoDay(ps[0].value[0])) + ps.filter((p) => p.value[1] !== null).map((p) => tipRow(p.color, p.seriesName, num(p.value[1], layer.digits ?? 3))).join('') },
    series: [
      ...sites.map((s, i) => ({ type: 'line', name: s.id, color: color(s), symbol: ['circle', 'rect', 'triangle', 'diamond'][i % 4], symbolSize: 6, lineStyle: { width: 2 }, data: withGaps(Object.entries(s.series[key] ?? {}).filter(([, v]) => v !== null).sort(([a], [b]) => a.localeCompare(b)).map(([k, v]): [number, number | null] => [day(k), v]), 92), ...(i ? {} : { markLine: { silent: true, symbol: 'none', data: marks.map((m) => refLine(m.x, m.name)) } }) })),
      ...(single ? [{ type: 'line', name: tx('Same-month median 2019–2024', '동월 중앙값 2019–2024'), color: MUTED, symbol: 'none', lineStyle: { width: 1.5, type: 'dashed' }, data: dates.map((x) => [day(x), single[x.slice(5, 7)] ?? null]) }] : []),
    ],
  }), [sites, key, layer, marks, color, dates, single, tx]);
  return (
    <Panel title={tx('Site time series', '지점 시계열')} actions={<>
      <Segmented label={tx('Variable', '변수')} value={key} onChange={setKey} options={keys.map((k) => ({ value: k, label: { c_factor: 'C', rusle_a: 'A', cumulative_deficit: tx('Deficit', '결손') }[k] ?? k.toUpperCase() }))} />
      <CsvButton disabled={!sites.length} onClick={() => csv(`sites_${key}`, ['date', ...sites.map((s) => s.id)], dates.map((x) => [x, ...sites.map((s) => s.series[key]?.[x])]))} /></>}>
      {sites.length ? <EChart option={option} height={400} label={`${tx(layer.title)} ${tx('at the selected sites', '선택 지점')}`} /> : <p className="text-muted">{tx('Select a site above.', '위에서 지점을 선택하세요.')}</p>}
    </Panel>
  );
}

function Comparison({ sites, date }: { sites: Site[]; date: string }) {
  const tx = useTx(), d = useData(), csv = useCsv(), microbial = d.sites!.microbialPublished, layer = (id: string) => d.manifest.layers.find((l) => l.id === id)!;
  const rows: [string, (s: Site) => string][] = [
    [tx('Longitude', '경도'), (s) => num(s.lon, 5)], [tx('Latitude', '위도'), (s) => num(s.lat, 5)],
    ...STATIC.map((id): [string, (s: Site) => string] => [`${tx(layer(id).title)}`, (s) => (typeof s.attributes[id] === 'number' ? displayValue(layer(id), s.attributes[id], tx) : NONE)]),
    ...DATED.map((id): [string, (s: Site) => string] => [`${tx(layer(id).title)} (${date})`, (s) => { const v = s.series[id]?.[date]; return typeof v === 'number' ? displayValue(layer(id), v, tx) : NONE; }]),
    ...(microbial ? [...new Set(sites.flatMap((s) => Object.keys(s.microbial ?? {})))].map((k): [string, (s: Site) => string] => [MICROBE[k] ? tx(...MICROBE[k]) : k, (s) => { const v = s.microbial?.[k]; return typeof v === 'number' ? num(v, 2) : (v ?? NONE); }]) : []),
  ];
  return (
    <Panel flush title={tx('Comparison', '지점 비교')} sub={microbial ? undefined : tx('Microbial diversity is not published in this build.', '미생물 다양성 자료는 이 빌드에서 공개하지 않습니다.')} actions={<CsvButton disabled={!sites.length} onClick={() => csv('sites_comparison', ['attribute', ...sites.map((s) => s.id)], rows.map(([k, f]) => [k, ...sites.map((s) => { const v = f(s); return v === NONE ? null : v; })]))} />}>
      {sites.length ? <div className="overflow-x-auto"><table className="data-table text-[13px]" data-testid="site-table"><thead><tr><th>{tx('Attribute', '항목')}</th>{sites.map((s) => <th key={s.id} className="!text-right">{s.id}</th>)}</tr></thead><tbody>{rows.map(([k, f]) => <tr key={k}><td className="whitespace-nowrap">{k}</td>{sites.map((s) => <td key={s.id} className="n whitespace-nowrap">{f(s)}</td>)}</tr>)}</tbody></table></div> : <p className="p-3 text-muted">{tx('Select a site above.', '위에서 지점을 선택하세요.')}</p>}
    </Panel>
  );
}

function Photos({ sites }: { sites: Site[] }) {
  const tx = useTx(), d = useData(), recs = (d.survey?.records ?? []).filter((r) => r.photos.length && sites.some((s) => s.id === r.siteId));
  return (
    <Panel title={tx('Field photos', '현장 사진')}>
      {recs.length ? <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 xl:grid-cols-6">{recs.slice(0, 18).map((r) => <figure key={r.id} className="border border-line"><img loading="lazy" src={d.base + r.photos[0]} alt={`${r.siteId} ${r.date}`} className="h-28 w-full object-cover" /><figcaption className="num px-1.5 py-1 text-[12px]">{r.siteId} {r.date}</figcaption></figure>)}</div> : <Unavailable reason={tx('No published photos for the selected sites.', '선택 지점의 공개 사진이 없습니다.')} />}
    </Panel>
  );
}
