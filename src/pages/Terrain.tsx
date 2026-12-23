import { useMemo, useState } from 'react';
import { EChart, type Option } from '@/charts/EChart';
import { AXIS, base, below, categoryAxis, INK, MUTED, TEAL, tipHead, tipRow, tooltip, valueAxis } from '@/charts/theme';
import { useCsv } from '@/components/common';
import { CsvButton, Field, Loading, Note, PageHead, Panel, Segmented, Unavailable } from '@/components/ui';
import { useData, useDate, useGrids, useLayer } from '@/hooks/data';
import { useTx } from '@/i18n';
import type { Layer } from '@/types/data';
import { num } from '@/utils/format';
import { describe, quantile, spearman, type Stats } from '@/utils/stats';

type Chart = 'scatter' | 'density' | 'box' | 'polar';
const PRESETS: { id: string; x: string; y: string; en: string; ko: string; first: Chart }[] = [
  { id: 'elevation', x: 'dem', y: 'ndvi_anomaly', en: 'Elevation and recovery', ko: '고도와 회복', first: 'density' },
  { id: 'slope', x: 'slope', y: 'rusle_a', en: 'Slope and soil loss', ko: '경사와 침식', first: 'box' },
  { id: 'aspect', x: 'aspect', y: 'ndmi', en: 'Aspect and NDMI', ko: '사면향과 NDMI', first: 'polar' },
  { id: 'tpi', x: 'tpi', y: 'ndvi_anomaly', en: 'TPI and NDVI anomaly', ko: 'TPI와 NDVI 편차', first: 'density' },
  { id: 'solar', x: 'solar', y: 'ndmi', en: 'Solar radiation and moisture', ko: '일사량과 수분', first: 'density' },
  { id: 'forest', x: 'forest_type', y: 'ndvi_anomaly', en: 'Forest type and recovery', ko: '임상과 회복', first: 'box' },
  { id: 'severity', x: 'burn_severity', y: 'ndvi_anomaly', en: 'Burn severity and recovery', ko: '피해등급과 회복', first: 'box' },
];
const SECTORS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
interface Bin { name: string; s: Stats }

function bins(layer: Layer, x: number[], y: number[], lang: (l: { en: string; ko: string }) => string): Bin[] {
  let names: string[], of: (v: number) => number;
  if (layer.kind === 'categorical') {
    const ids = [...new Set(x)].sort((a, b) => a - b);
    names = ids.map((i) => { const c = layer.classes?.find((k) => k.id === i); return c ? lang(c) : String(i); }); of = (v) => ids.indexOf(v);
  } else if (layer.circular) { names = SECTORS; of = (v) => Math.floor(((v + 22.5) % 360) / 45); } else {
    const s = Float64Array.from(x).sort(), edges = [...new Set([0.2, 0.4, 0.6, 0.8].map((q) => quantile(s, q)))], d = s[s.length - 1] - s[0] > 20 ? 0 : 1;
    names = [...edges.map((e, i) => (i ? `${num(edges[i - 1], d)}–${num(e, d)}` : `< ${num(e, d)}`)), `≥ ${num(edges.at(-1), d)}`]; of = (v) => edges.filter((e) => v >= e).length;
  }
  const groups: number[][] = names.map(() => []);
  x.forEach((v, i) => groups[of(v)]?.push(y[i]));
  return groups.flatMap((g, i) => { const s = describe(g); return s ? [{ name: names[i], s }] : []; });
}

export default function Terrain() {
  const tx = useTx(), d = useData(), date = useDate(), csv = useCsv();
  const [id, setId] = useState('elevation'), preset = PRESETS.find((p) => p.id === id)!, [basis, setBasis] = useState<'pixel' | 'site'>('pixel'), [choice, setChoice] = useState<Chart | null>(null);
  const lx = useLayer(preset.x), ly = useLayer(preset.y), categorical = lx.kind === 'categorical', circular = !!lx.circular;
  const charts: Chart[] = basis === 'site' ? ['scatter'] : categorical ? ['box'] : circular ? ['polar', 'box'] : ['density', 'scatter', 'box'];
  const chart = choice && charts.includes(choice) ? choice : charts.includes(preset.first) ? preset.first : charts[0];
  const g = useGrids([[preset.x, date], [preset.y, date]]);

  const data = useMemo(() => {
    const x: number[] = [], y: number[] = [], names: string[] = [];
    if (basis === 'pixel') { const [a, b] = g.data ?? []; a?.forEach((v, i) => { if (!Number.isNaN(v) && !Number.isNaN(b[i])) { x.push(v); y.push(b[i]); } }); } else for (const s of d.sites?.sites ?? []) {
      const at = (k: string) => { const now = s.series[k]?.[date]; if (now !== undefined) return now; const m = /^(\w+)_anomaly$/.exec(k)?.[1]; const v = m && s.series[m]?.[date], r = m && s.baseline[m]?.[date.slice(5, 7)]; return typeof v === 'number' && typeof r === 'number' ? v - r : (s.attributes[k] ?? null); };
      const a = at(preset.x), b = at(preset.y);
      if (typeof a === 'number' && typeof b === 'number') { x.push(a); y.push(b); names.push(s.id); }
    }
    return { x, y, names };
  }, [basis, g.data, d.sites, date, preset]);
  const groups = useMemo(() => (basis === 'pixel' && data.x.length ? bins(lx, data.x, data.y, (c) => tx(c)) : []), [basis, data, lx, tx]);
  const rho = !categorical && !circular && data.x.length > 2 ? spearman(data.x, data.y) : null;
  const nameOf = (l: Layer) => `${tx(l.title)}${l.unit && l.unit !== '–' ? ` (${l.unit})` : ''}`;

  const option = useMemo<Option>(() => {
    const dy = ly.digits ?? 3, xAxis = { ...valueAxis('', { axisLine: { show: true, lineStyle: { color: AXIS } } }), ...below(nameOf(lx)) }, grid = { left: 58, right: 24, top: 36, bottom: 48 };
    if (chart === 'box') return {
      ...base, grid: { ...grid, bottom: 60 }, xAxis: categoryAxis(groups.map((b) => b.name), { ...below(nameOf(lx)), nameGap: 40, axisLabel: { color: INK, fontSize: 12, interval: 0, width: 96, overflow: 'break' } }), yAxis: valueAxis(nameOf(ly)),
      tooltip: { ...tooltip, trigger: 'item', formatter: (p: { dataIndex: number }) => { const { name, s } = groups[p.dataIndex]; return tipHead(name) + [['P90', s.p90], ['Q3', s.q3], [tx('Median', '중앙값'), s.median], ['Q1', s.q1], [tx('Mean', '평균'), s.mean]].map(([k, v]) => tipRow(undefined, String(k), num(v as number, dy))).join('') + tipRow(undefined, 'n', num(s.n, 0)); } },
      // Whiskers at P10/P90, so single extreme pixels do not set the scale.
      series: [{ type: 'boxplot', data: groups.map(({ s }) => [s.p10, s.q1, s.median, s.q3, s.p90]), boxWidth: [12, 60], itemStyle: { color: '#cfe5e4', borderColor: TEAL, borderWidth: 1.5 } }],
    };
    if (chart === 'polar') return {
      ...base, polar: { center: ['50%', '52%'], radius: '72%' }, angleAxis: { type: 'category', data: groups.map((b) => b.name), startAngle: 112.5, axisLine: { lineStyle: { color: AXIS } }, axisLabel: { color: INK } },
      radiusAxis: { scale: true, min: (v: { min: number; max: number }) => +(v.min - (v.max - v.min) * 0.8).toFixed(3), axisLabel: { color: MUTED, fontSize: 11, formatter: (v: number) => num(v, 2) }, splitNumber: 3 },
      tooltip: { ...tooltip, trigger: 'item', formatter: (p: { dataIndex: number }) => { const b = groups[p.dataIndex]; return tipHead(b.name) + tipRow(TEAL, tx('Median', '중앙값'), num(b.s.median, dy)) + tipRow(undefined, 'n', num(b.s.n, 0)); } },
      series: [{ type: 'bar', coordinateSystem: 'polar', data: groups.map((b) => b.s.median), color: TEAL, barCategoryGap: '8%' }],
    };
    if (chart === 'density') {
      const N = 40, sx = Float64Array.from(data.x).sort(), sy = Float64Array.from(data.y).sort(), [x0, x1, y0, y1] = [quantile(sx, 0.005), quantile(sx, 0.995), quantile(sy, 0.005), quantile(sy, 0.995)], count = new Map<number, number>();
      data.x.forEach((v, i) => { const a = Math.floor(((v - x0) / (x1 - x0)) * N), b = Math.floor(((data.y[i] - y0) / (y1 - y0)) * N); if (a >= 0 && b >= 0 && a < N && b < N) count.set(b * N + a, (count.get(b * N + a) ?? 0) + 1); });
      const cells = [...count].map(([k, n]) => [x0 + (((k % N) + 0.5) * (x1 - x0)) / N, y0 + ((Math.floor(k / N) + 0.5) * (y1 - y0)) / N, n]), max = Math.max(1, ...cells.map((c) => c[2]));
      return {
        ...base, grid: { ...grid, right: 84 }, xAxis: { ...xAxis, min: x0, max: x1, axisLabel: { ...xAxis.axisLabel, showMinLabel: false, showMaxLabel: false } }, yAxis: valueAxis(nameOf(ly), { min: y0, max: y1, axisLabel: { color: MUTED, fontSize: 11.5, showMinLabel: false, showMaxLabel: false, formatter: (v: number) => num(v, 2) } }),
        visualMap: { min: 0, max, right: 4, top: 'middle', itemWidth: 12, itemHeight: 120, calculable: false, dimension: 2, text: [tx('Pixels', '픽셀'), ''], formatter: (v: number) => num(v, 0), inRange: { color: ['#e8f1f1', '#7fb7b8', '#0b7476', '#0a3440'] }, textStyle: { color: MUTED, fontSize: 11 } },
        tooltip: { ...tooltip, trigger: 'item', formatter: (p: { value: number[] }) => tipRow(undefined, tx(lx.title), num(p.value[0], 1)) + tipRow(undefined, tx(ly.title), num(p.value[1], dy)) + tipRow(undefined, tx('Pixels', '픽셀'), num(p.value[2], 0)) },
        series: [{ type: 'custom', data: cells, encode: { x: 0, y: 1 }, renderItem: (_: unknown, api: { value: (i: number) => number; coord: (p: number[]) => number[]; size: (p: number[]) => number[]; visual: (k: string) => string }) => { const [cx, cy] = api.coord([api.value(0), api.value(1)]), [w, h] = api.size([(x1 - x0) / N, (y1 - y0) / N]); return { type: 'rect', shape: { x: cx - w / 2, y: cy - h / 2, width: w + 0.5, height: h + 0.5 }, style: { fill: api.visual('color') } }; } }],
      };
    }
    const step = Math.max(1, Math.ceil(data.x.length / 2500)); // every nth cell in grid order
    return {
      ...base, grid, yAxis: valueAxis(nameOf(ly)),
      xAxis: categorical ? { ...xAxis, minInterval: 1, axisLabel: { ...xAxis.axisLabel, formatter: (v: number) => { const c = lx.classes?.find((k) => k.id === v); return c ? tx(c) : ''; } } } : xAxis,
      tooltip: { ...tooltip, trigger: 'item', formatter: (p: { value: [number, number, string?] }) => (p.value[2] ? tipHead(p.value[2]) : '') + tipRow(undefined, tx(lx.title), num(p.value[0], lx.digits ?? 1)) + tipRow(undefined, tx(ly.title), num(p.value[1], dy)) },
      series: [{ type: 'scatter', color: TEAL, symbolSize: basis === 'site' ? 10 : 3, itemStyle: { opacity: basis === 'site' ? 1 : 0.45 }, data: data.x.flatMap((v, i) => (i % step ? [] : [[v, data.y[i], data.names[i]]])), label: { show: basis === 'site', position: 'right', color: INK, fontSize: 11.5, formatter: (p: { value: [number, number, string] }) => p.value[2] }, labelLayout: { hideOverlap: false, moveOverlap: 'shiftY' } }],
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chart, groups, data, lx, ly, basis, categorical, tx]);

  return (
    <>
      <PageHead title={tx('Terrain Analysis', '지형 분석')} sub={tx('How recovery, moisture and soil loss vary with terrain, forest type and burn severity.', '회복, 수분, 토양유실량이 지형·임상·피해등급에 따라 어떻게 다른지 비교합니다.')}>
        <Segmented label={tx('Basis', '분석 단위')} value={basis} onChange={setBasis} options={[{ value: 'pixel', label: tx('Pixels', '픽셀 기반') }, { value: 'site', label: tx('Sites', '지점 기반'), disabled: !d.sites }]} />
      </PageHead>
      <Note>{basis === 'pixel'
        ? tx('Neighbouring 20 m pixels are not independent. Coefficients here are descriptive and no p-values are given.', '인접한 20 m 픽셀은 서로 독립이 아닙니다(공간자기상관). 계수는 기술통계이며 p값은 제시하지 않습니다.')
        : tx('Ten sites at most. The plot shows the individual sites; it does not support a general statement about the basin.', '지점은 최대 10개입니다. 개별 지점의 값을 보여줄 뿐 유역 전체로 일반화할 수 없습니다.')}</Note>
      <Panel title={`${tx(preset)} · ${date}`} sub={basis === 'pixel' ? tx('Valid basin pixels', '유역 내 유효 픽셀') : tx('Sampling sites', '채취지점')}
        actions={<>
          <Field label={tx('Relation', '관계')}><select className="control" value={id} data-testid="relation" onChange={(e) => { setId(e.target.value); setChoice(null); }}>{PRESETS.map((p) => <option key={p.id} value={p.id}>{tx(p)}</option>)}</select></Field>
          {charts.length > 1 && <Segmented<Chart> label={tx('Chart', '그래프')} value={chart} onChange={setChoice} options={charts.map((c) => ({ value: c, label: { scatter: tx('Scatter', '산점도'), density: tx('Heatmap', '히트맵'), box: tx('Boxplot', '박스플롯'), polar: tx('Polar', '극좌표') }[c] }))} />}
          <CsvButton disabled={!data.x.length} onClick={() => (basis === 'pixel' ? csv(`terrain_${id}_${date}`, ['class', 'n', 'mean', 'median', 'sd', 'q1', 'q3'], groups.map(({ name, s }) => [name, s.n, s.mean, s.median, s.sd, s.q1, s.q3]), [`${ly.title.en} by ${lx.title.en}`]) : csv(`terrain_${id}_sites_${date}`, ['site', preset.x, preset.y], data.x.map((v, i) => [data.names[i], v, data.y[i]])))} />
        </>}>
        {basis === 'pixel' && g.loading ? <Loading className="min-h-96" /> : !data.x.length ? <Unavailable reason={tx(`Needs ${lx.title.en} and ${ly.title.en} for this date.`, `이 날짜의 ${lx.title.ko}, ${ly.title.ko} 자료가 필요합니다.`)} /> : <EChart key={`${id}${chart}${basis}`} option={option} height={440} label={tx(preset)} />}
        <p className="mt-1 text-[12.5px] text-muted">n = {num(data.x.length, 0)}{rho !== null && <> · Spearman ρ = {num(rho, 2)}</>}{chart === 'box' && <> · {tx('Boxes: quartiles. Whiskers: 10th and 90th percentile.', '상자: 사분위수, 수염: 10·90 백분위수.')}{!categorical && !circular && tx(' Five classes of equal pixel count.', ' 픽셀 수가 같은 5개 구간.')}</>}{chart === 'polar' && <> · {tx('Bar length: median. The radial axis does not start at zero.', '막대 길이: 중앙값. 반지름 축은 0에서 시작하지 않습니다.')}</>}{chart === 'scatter' && basis === 'pixel' && <> · {tx('At most 2,500 pixels are drawn; ρ uses all.', '최대 2,500개 픽셀만 표시하며 ρ는 전체로 계산합니다.')}</>}</p>
      </Panel>
      {groups.length > 0 && (
        <Panel flush title={tx('Summary by class', '구간별 요약')} sub={nameOf(ly)}><div className="overflow-x-auto"><table className="data-table text-[13px]"><thead><tr><th>{tx(lx.title)}</th>{['n', tx('Mean', '평균'), tx('Median', '중앙값'), tx('SD', '표준편차'), 'Q1', 'Q3'].map((h) => <th key={h} className="!text-right">{h}</th>)}</tr></thead>
          <tbody>{groups.map(({ name, s }) => <tr key={name}><td>{name}</td><td className="n">{num(s.n, 0)}</td>{(['mean', 'median', 'sd', 'q1', 'q3'] as const).map((k) => <td key={k} className="n">{num(s[k], ly.digits ?? 3)}</td>)}</tr>)}</tbody></table></div></Panel>
      )}
    </>
  );
}
