import { useMemo, useState } from 'react';
import { EChart, type Option } from '@/charts/EChart';
import { base, legend, padStart, refLine, timeAxis, tipHead, tipRow, tooltip, valueAxis } from '@/charts/theme';
import { useCsv, useStudyMarks, withGaps } from '@/components/common';
import { coefficients, isExtension, LayerInfo, MethodTable, originText, RoleBadge, rText, useMethods } from '@/components/contract';
import { StatsTable } from '@/components/StatsTable';
import { CsvButton, Field, KeyValue, Loading, Note, Panel, Segmented, Unavailable } from '@/components/ui';
import { useData, useTable } from '@/hooks/data';
import { useTx } from '@/i18n';
import { LazyMap } from '@/maps/LazyMap';
import { Legend } from '@/maps/Legend';
import { Swipe } from '@/maps/Swipe';
import type { Layer, MethodVersion, RSource } from '@/types/data';
import { day, isoDay, NONE, num } from '@/utils/format';
import { breakColors, breakIndex, SERIES } from '@/utils/palette';

const SCENARIO: Partial<Record<RSource, RegExp>> = { fixed844: /^fixed/i, dynamic844: /^dynamic\d/i, idw: /idw/i };
const COLOR: Record<RSource, string> = { fixed844: SERIES[1], dynamic844: SERIES[0], idw: SERIES[2], event: SERIES[3], other: SERIES[4] };
const PERIOD = ['PRE', 'POST', 'AFTER'] as const;

type Origin = 'all' | 'research' | 'extension';
/** Soil loss maps of one version, one layer per kind of R. Single dates that a series of the same R repeats are left to the Map Explorer. */
const useSoilLoss = (method: string | null): Layer[] => { const d = useData(); return useMemo(() => { const all = d.manifest.layers.filter((l) => l.group !== 'internal' && l.method === method && l.temporal === 'dated' && l.variable !== 'C'), n = (l: Layer) => Object.keys(l.entries!); return all.filter((l) => !all.some((m) => m !== l && m.rSource === l.rSource && n(m).length > n(l).length && n(l).every((k) => m.entries![k]))); }, [d, method]); };
const originOf = (layers: Layer[], date: string) => layers.map((l) => l.entries?.[date]?.origin).find(Boolean) ?? null;
const datesOf = (layers: Layer[]) => [...new Set(layers.flatMap((l) => Object.keys(l.entries ?? {})))].sort();
const meanOf = (l: Layer, date: string) => l.asset?.statistics?.[date]?.mean;

/** Delivered RUSLE results of a contract package. Nothing on this page is recalculated. */
export function ErosionVersions() {
  const tx = useTx(), d = useData(), all = useMethods(), pick = all.find((m) => m.id === d.contract!.view.method), primary = all.some((m) => m.role === 'primary');
  return (
    <>
      <Note>{tx('These values are model estimates of potential soil loss from sheet and rill erosion. They are not measured erosion, sediment yield or stream sediment load. No new monthly results are calculated here.', '면상·세류 침식에 의한 잠재 토양유실량의 모델 추정치입니다. 실측 침식량, 토사유출량 또는 하천 유사량이 아닙니다. 이 화면에서 신규 월별 결과를 계산하지 않습니다.')}</Note>
      <Panel flush title={tx('Method versions of the C factor', 'C 인자 방법 버전')} sub={primary ? tx('Results of different versions are never combined.', '서로 다른 버전의 결과는 합치지 않습니다.') : tx('No version is confirmed as the default yet. Choose one to see its results.', '기본 버전이 아직 확정되지 않았습니다. 결과를 보려면 버전을 선택하세요.')}>
        {all.length ? <MethodTable /> : <Unavailable reason={tx('The package has no RUSLE results.', '패키지에 RUSLE 결과가 없습니다.')} />}
      </Panel>
      {pick && <Results key={pick.id} method={pick} />}
      <Versions />
      <AnalysisSets />
    </>
  );
}

const unitsOf = (layers: Layer[]) => [...new Set(layers.map((l) => l.unit ?? '–'))].join(', ');

function Results({ method }: { method: MethodVersion }) {
  const tx = useTx(), d = useData(), csv = useCsv(), layers = useSoilLoss(method.id), [origin, setOrigin] = useState<Origin>('all'), every = datesOf(layers), ext = every.filter((x) => isExtension(originOf(layers, x)));
  const dates = useMemo(() => datesOf(layers).filter((x) => origin === 'all' || isExtension(originOf(layers, x)) === (origin === 'extension')), [layers, origin]);
  const [sel, setSel] = useState<[string, string] | null>(null), layer = layers.find((l) => l.id === sel?.[0]) ?? layers[0], date = sel && dates.includes(sel[1]) ? sel[1] : (dates.at(-1) ?? '');
  if (!layer) return <Panel title={method.label}><Unavailable reason={tx('No soil loss maps in this version.', '이 버전의 토양유실량 지도가 없습니다.')} /></Panel>;
  const colors = breakColors(layer), s = layer.asset!.statistics![date], cond = d.manifest.conditions, name = (x: string) => PERIOD.find((k) => cond[k] === x);
  return (
    <>
      <div className="grid gap-3 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <Panel title={<>{tx('Mean soil loss by R and C date', 'R 종류·C 시점별 평균 토양유실량')} <RoleBadge role={method.role} /></>} sub={`${method.label} · ${coefficients(method).map(([k, v]) => `${k} ${v}`).join(', ')}`}
          actions={<CsvButton onClick={() => csv(`rusle_${method.id}`, ['method_version', 'model_role', 'alpha', 'beta', 'c_floor', 'R_type', 'C_date', 'R', 'mean', 'median', 'sd', 'p95', 'valid_pixels', 'quality_status', 'product_origin'],
            layers.flatMap((l) => Object.entries(l.entries!).filter(([k]) => dates.includes(k)).map(([k, e]) => { const v = l.asset!.statistics![k]; return [method.id, method.role, method.alpha, method.beta, method.cFloor, l.rSource, k, e.r ?? d.rFactor?.delivered?.find((x) => x.source === l.rSource && (l.rSource === 'fixed844' || x.period?.endsWith(k)) && x.uniform)?.value, v?.mean, v?.median, v?.sd, v?.p95, v?.n, e.quality, e.origin]; })), [`Unit: ${unitsOf(layers)}. RUSLE model estimate, not measured. As delivered.`])} />}>
          {ext.length > 0 && ext.length < every.length && <div className="mb-2 flex flex-wrap items-center gap-2"><Segmented label={tx('Produced by', '산출 구분')} value={origin} onChange={setOrigin} options={[{ value: 'all', label: `${tx('All', '전체')} ${every.length}` }, { value: 'research', label: `${tx('Research results', '기존 연구 재현')} ${every.length - ext.length}` }, { value: 'extension', label: `${tx('Pipeline extension', '파이프라인 확장')} ${ext.length}` }]} /></div>}
          <div className="max-h-[26rem] overflow-auto">
            <table className="w-full border-separate border-spacing-0.5 text-center" data-testid="matrix">
              <thead><tr><td />{layers.map((l) => <th key={l.id} scope="col" className="px-1 pb-1 text-[12.5px] font-medium">{rText(l.rSource, tx)}</th>)}{ext.length > 0 && <th scope="col" className="px-1 pb-1 text-[12.5px] font-medium">{tx('Produced by', '산출 구분')}</th>}</tr></thead>
              <tbody>{dates.map((x) => (
                <tr key={x}>
                  <th scope="row" className="whitespace-nowrap pr-2 text-left font-medium">{name(x) && <>C {name(x)} </>}<span className={`num text-[11.5px] font-normal text-muted ${dates.length > 4 ? '' : 'block'}`}>{x}</span></th>
                  {layers.map((l) => {
                    const v = meanOf(l, x), c = v !== undefined ? colors[breakIndex(layer.breaks!, v)] : null, on = l.id === layer.id && x === date, dark = c && c[0] * 0.3 + c[1] * 0.59 + c[2] * 0.11 < 140;
                    return <td key={l.id} className="p-0"><button type="button" disabled={!c} aria-pressed={on} onClick={() => setSel([l.id, x])} style={{ background: c ? `rgb(${c.join()})` : undefined, color: dark ? '#fff' : undefined }} className={`num w-full border text-[1.05rem] ${dates.length > 4 ? 'h-9' : 'h-16'} ${on ? 'border-navy outline outline-2 outline-navy' : 'border-ink/60'}`}>{num(v, 1)}</button></td>;
                  })}
                  {ext.length > 0 && <td className="whitespace-nowrap px-1 text-[12px] text-muted">{originText(originOf(layers, x), tx)}</td>}
                </tr>
              ))}</tbody>
            </table>
          </div>
          <p className="mt-2 text-[12.5px] text-muted">{unitsOf(layers)}. {tx('Basin mean. Dynamic R uses the rain before each image date; the fixed R is the same on every date.', '유역 평균입니다. 변동 R은 영상일 직전 강우를, 고정 R은 모든 시점에 같은 값을 사용합니다.')}</p>
          {s && <div className="mt-3 grid gap-x-6 gap-y-3 sm:grid-cols-2" data-testid="scenario-stats"><StatsTable s={s} layer={layer} areaHa={d.manifest.grid ? (s.n * d.manifest.grid.transform[0] ** 2) / 1e4 : null} /><LayerInfo layer={layer} date={date} /></div>}
        </Panel>
        <Panel flush title={`${tx(layer.title)} · ${date}`}>
          <div className="flex h-full flex-col"><LazyMap layerId={layer.id} date={date} className="h-[27rem] grow" /><div className="border-t border-line p-3"><Legend layer={layer} /></div></div>
        </Panel>
      </div>
      <div className="grid gap-3 xl:grid-cols-2">
        <Groups method={method} layer={layer} date={date} />
        <History method={method} layers={layers} dates={dates} />
      </div>
    </>
  );
}

/** The archived scenario table. It is only shown with the version it was calculated with. */
function Groups({ method, layer, date }: { method: MethodVersion; layer: Layer; date: string }) {
  const tx = useTx(), d = useData(), { data: f, loading } = useTable('scenarios'), [domain, setDomain] = useState('soil_excluding_water'), csv = useCsv();
  const period = PERIOD.find((k) => d.manifest.conditions[k] === date), scenario = SCENARIO[layer.rSource ?? 'other'], mine = f && f.method === method.id && scenario && period ? f.rows.filter((r) => scenario.test(r.scenario)) : [];
  const names: Record<string, string> = { all_valid_including_water: tx('All valid pixels', '전체 유효 픽셀'), soil_excluding_water: tx('Soil, without water', '수역 제외 토양'), forest_only: tx('Forest only', '산림만') };
  const classOf = (g: string) => {
    if (g === 'all') return tx('All', '전체');
    const [, kind, id] = /^(severity|forest_frtp)_(\d+)$/.exec(g) ?? [], l = d.manifest.layers.find((x) => x.id === (kind === 'severity' ? 'burn_severity' : 'forest_type')), c = l?.classes?.find((x) => x.id === +id);
    return c ? tx(c) : g;
  };
  const rows = mine.filter((r) => r.domain === domain && r.variable === `A_${period}`), change = mine.filter((r) => r.group === 'all' && !r.variable.startsWith('A_') && (r.domain === domain || r.domain === 'all_valid_ratio_rule'));
  const label: Record<string, string> = { dA_fire: 'A(POST) − A(PRE)', dA_after: 'A(AFTER) − A(POST)', ratio_POST_PRE: 'A(POST) / A(PRE)', ratio_AFTER_PRE: 'A(AFTER) / A(PRE)' };
  return (
    <Panel flush title={tx('By burn severity and forest type', '피해등급·임상별 통계')} sub={`${tx('As archived in the study', '연구 보관 결과 그대로')}, ${layer.unit}`} actions={<>
      <Field label={tx('Pixels', '대상')}><select className="control" value={domain} onChange={(e) => setDomain(e.target.value)}>{Object.entries(names).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
      <CsvButton disabled={!mine.length} onClick={() => csv(`rusle_scenarios_${scenario}`, ['method_version', 'scenario', 'domain', 'variable', 'group', 'n', 'mean', 'median', 'sd', 'p95', 'area_ha'], mine.map((r) => [method.id, r.scenario, r.domain, r.variable, r.group, r.n, r.mean, r.median, r.sd, r.p95, r.areaHa]))} /></>}>
      {loading ? <Loading /> : !rows.length ? <Unavailable reason={tx('The package has no such table for this version and date.', '이 버전과 날짜의 통계표가 패키지에 없습니다.')} /> : (
        <div className="overflow-x-auto"><table className="data-table text-[13px]" data-testid="groups"><thead><tr><th>{tx('Class', '등급')}</th>{[tx('Mean', '평균'), tx('Median', '중앙값'), tx('SD', '표준편차'), 'P95', tx('Valid pixels', '유효 픽셀')].map((h) => <th key={h} className="!text-right">{h}</th>)}</tr></thead>
          <tbody>{[...rows.map((r) => ({ r, name: classOf(r.group), digits: 1 })), ...change.map((r) => ({ r, name: label[r.variable] ?? r.variable, digits: r.variable.startsWith('ratio') ? 2 : 1 }))].map(({ r, name, digits }) => <tr key={r.variable + r.group}><td>{name}</td>{[r.mean, r.median, r.sd, r.p95].map((v, i) => <td key={i} className="n">{num(v, digits)}</td>)}<td className="n">{num(r.n, 0)}</td></tr>)}</tbody></table></div>
      )}
      {f?.caution && d.mode === 'private' && rows.length > 0 && <p className="px-3 py-2 text-[12.5px] text-muted">{f.caution}</p>}
    </Panel>
  );
}

function History({ method, layers, dates }: { method: MethodVersion; layers: Layer[]; dates: string[] }) {
  const tx = useTx(), marks = useStudyMarks(), extended = dates.some((x) => isExtension(originOf(layers, x)));
  const option = useMemo<Option>(() => ({
    ...base, legend: legend(), grid: { left: 50, right: 20, top: 58, bottom: 28 }, xAxis: timeAxis({ ...padStart, max: (v: { min: number; max: number }) => v.max + (v.max - v.min) * 0.06 }), yAxis: valueAxis(`A (${unitsOf(layers)})`, { scale: false }),
    tooltip: { ...tooltip, trigger: 'axis', formatter: (ps: { seriesIndex: number; seriesName: string; value: [number, number | null]; color: string }[]) => { const x = isoDay(ps[0].value[0]); return tipHead(x) + ps.filter((p) => p.value[1] !== null).map((p) => tipRow(COLOR[layers[p.seriesIndex].rSource ?? 'other'], p.seriesName, `${num(p.value[1], 1)} (n = ${num(layers[p.seriesIndex].asset?.statistics?.[x]?.n, 0)})`)).join('') + (extended ? tipRow('transparent', tx('Produced by', '산출 구분'), originText(originOf(layers, x), tx)) : ''); } },
    series: layers.map((l, i) => ({ type: 'line', name: rText(l.rSource, tx), color: COLOR[l.rSource ?? 'other'], symbol: 'circle', symbolSize: 6, connectNulls: false, lineStyle: { width: 2 }, data: withGaps(dates.filter((x) => l.entries![x]).map((x): [number, number | null] => [day(x), meanOf(l, x) ?? null])).map((v) => (v[1] !== null && isExtension(l.entries![isoDay(v[0])]?.origin) ? { value: v, itemStyle: { color: '#fff', borderColor: COLOR[l.rSource ?? 'other'], borderWidth: 1.5 } } : v)),
      ...(i ? {} : { markLine: { silent: true, symbol: 'none', data: marks.map((m) => refLine(m.x, m.name)) } }) })),
  }), [layers, dates, extended, marks, tx]);
  return (
    <Panel title={tx('Mean soil loss over time', '평균 토양유실량 시계열')} sub={tx(`${method.label} only. Lines are not drawn over gaps longer than two months.`, `${method.label} 결과만 표시. 두 달이 넘는 공백은 선으로 잇지 않습니다.`)}>
      <EChart option={option} height={300} label={tx('Mean soil loss over time', '평균 토양유실량 시계열')} />
      <p className="mt-2 text-[12.5px] text-muted">{extended && tx('Filled: research results. Hollow: later pipeline extension. ', '채운 점은 기존 연구 재현, 빈 점은 이후 파이프라인 확장입니다. ')}{tx('Each mean uses the valid pixels of its own date, so n differs between dates.', '각 평균은 해당 날짜의 유효 픽셀로 계산하므로 날짜마다 n이 다릅니다.')}</p>
    </Panel>
  );
}

/** Two coefficient versions on one map. */
function Versions() {
  const tx = useTx(), d = useData(), all = useMethods(), usable = all.filter((m) => d.manifest.layers.some((l) => l.group !== 'internal' && l.method === m.id && l.temporal === 'dated' && l.variable !== 'C'));
  const [a, setA] = useState<string | null>(null), [b, setB] = useState<string | null>(null), [date, setDate] = useState<string | null>(null);
  const left = usable.find((m) => m.id === a) ?? usable[0], right = usable.find((m) => m.id === b && m !== left) ?? usable.find((m) => m !== left);
  const lLayers = useSoilLoss(left?.id ?? null), rLayers = useSoilLoss(right?.id ?? null);
  // Prefer the pair with the same kind of R, so that the coefficients are the main difference.
  const pair = lLayers.flatMap((x) => rLayers.map((y) => ({ x, y, dates: datesOf([x]).filter((k) => y.entries?.[k]) }))).filter((p) => p.dates.length).sort((p, q) => +(q.x.rSource === q.y.rSource) - +(p.x.rSource === p.y.rSource))[0];
  if (usable.length < 2 || !left || !right) return null;
  const at = pair ? (date && pair.dates.includes(date) ? date : pair.dates.at(-1)!) : '';
  const select = (label: string, value: string, set: (v: string) => void, not: string) => <Field label={label}><select className="control" value={value} onChange={(e) => set(e.target.value)}>{usable.filter((m) => m.id !== not).map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}</select></Field>;
  return (
    <Panel flush title={tx('Compare two method versions', '방법 버전 비교')} sub={tx('Same date, same colour classes', '같은 날짜, 같은 색상 구간')} actions={<>
      {select(tx('Left', '왼쪽'), left.id, setA, '')}{select(tx('Right', '오른쪽'), right.id, setB, left.id)}
      {pair && <Field label={tx('Date', '날짜')}><select className="control num" value={at} onChange={(e) => setDate(e.target.value)}>{pair.dates.map((x) => <option key={x}>{x}</option>)}</select></Field>}</>}>
      {!pair ? <Unavailable reason={tx('The two versions have no date in common.', '두 버전에 공통된 날짜가 없습니다.')} /> : (
        <div className="grid lg:grid-cols-[minmax(0,1fr)_22rem]" data-testid="version-compare">
          <Swipe key={pair.x.id + pair.y.id} className="h-[27rem] lg:h-full lg:min-h-[27rem]" left={{ layerId: pair.x.id, date: at }} right={{ layerId: pair.y.id, date: at }} />
          <div className="space-y-3 border-line p-3 max-lg:border-t lg:border-l">
            {([[tx('Left', '왼쪽'), left, pair.x], [tx('Right', '오른쪽'), right, pair.y]] as const).map(([side, m, l]) => { const s = l.asset?.statistics?.[at]; return (
              <div key={side}><h3 className="mb-1 flex flex-wrap items-center gap-1.5 font-medium">{side}: {m.label} <RoleBadge role={m.role} /></h3>
                <KeyValue rows={[[tx('Coefficients', '계수'), coefficients(m).filter(([, v]) => v !== NONE).map(([k, v]) => `${k} ${v}`).join(', ') || NONE], [tx('R type', 'R 종류'), rText(l.rSource, tx)], [tx('Mean', '평균'), num(s?.mean, 1), l.unit], [tx('Median', '중앙값'), num(s?.median, 1), l.unit], [tx('Valid pixels', '유효 픽셀'), num(s?.n, 0)]]} /></div>); })}
            <p className="text-[12.5px] text-muted">{tx('The two results can also differ in the R value and in the image source, so the whole difference must not be read as an effect of the coefficients.', '두 결과는 적용 R 값과 영상 원자료도 다를 수 있으므로 차이 전체를 계수의 효과로 해석하면 안 됩니다.')}</p>
            <Legend layer={pair.y} />
          </div>
        </div>
      )}
    </Panel>
  );
}

/** Reference results over fixed pixel sets. They are tables on purpose: a line through both sets would join means of different pixels. */
function AnalysisSets() {
  const tx = useTx(), d = useData(), { data: f } = useTable('analysis'), csv = useCsv();
  if (!f?.sets.length || d.mode !== 'private') return null;
  const unit = 't ha⁻¹', cell = (v: number | null, k = 1) => <td className="n">{num(v, k)}</td>, head = (xs: string[]) => <thead><tr>{xs.map((x, i) => <th key={x} className={i ? '!text-right' : ''}>{x}</th>)}</tr></thead>;
  return (
    <Panel title={tx('Results over common pixels', '공통 픽셀 분석집합')} sub={tx('The two sets cover different pixels. Their means are not compared with each other or joined into one series.', '두 집합은 대상 픽셀이 서로 다릅니다. 평균을 서로 비교하거나 한 시계열로 연결하지 않습니다.')} actions={<CsvButton onClick={() => csv('rusle_analysis_sets', ['set', 'common_pixels', 'period', 'n', 'R', 'ndvi_mean', 'a_fixed_r_mean', 'a_fixed_r_median', 'a_dynamic_r_mean'], f.sets.flatMap((s) => s.rows.map((r) => [s.id, s.pixels, r.period, r.n, r.r, r.ndvi, r.fixed, r.fixedMedian, r.dynamic])))} />}>
      <div className="grid gap-4 xl:grid-cols-2" data-testid="analysis-sets">{f.sets.map((s) => (
        <section key={s.id} className="border border-line"><h3 className="border-b border-line bg-sunken px-3 py-1.5 font-medium">{s.id === 'fixed' ? tx('Fixed R, three dates', '고정 R, 세 시점') : tx('Dynamic R, September of each year', '변동 R, 연도별 9월')} <span className="num font-normal text-muted">n = {s.pixels === null ? tx('varies', '행마다 다름') : num(s.pixels, 0)}</span></h3>
          <div className="overflow-x-auto"><table className="data-table text-[13px]">
            {s.id === 'fixed' ? head([tx('Period', '시점'), `${tx('Mean', '평균')} (${unit} yr⁻¹)`, `${tx('Median', '중앙값')} (${unit} yr⁻¹)`, tx('Pixels', '픽셀')]) : head([tx('Period', '시점'), 'NDVI', 'R', `${tx('Dynamic R', '변동 R')} (${unit})`, `${tx('Fixed R', '고정 R')} (${unit} yr⁻¹)`, tx('Pixels', '픽셀')])}
            <tbody>{s.rows.map((r) => <tr key={r.period}><td className="num">{r.period}</td>{s.id === 'fixed' ? <>{cell(r.fixed)}{cell(r.fixedMedian)}</> : <>{cell(r.ndvi, 3)}{cell(r.r, 0)}{cell(r.dynamic)}{cell(r.fixed)}</>}{cell(r.n, 0)}</tr>)}</tbody></table></div>
        </section>))}</div>
      {f.sensitivity.length > 0 && <details className="mt-3"><summary>{tx('Sensitivity to the coefficients', '계수 민감도')} ({f.sensitivity.length})</summary><p className="my-1 text-[12.5px] text-muted">{tx('For comparison only. Not part of the main results.', '비교용이며 기본 결과에 포함되지 않습니다.')}</p>
        <div className="max-h-80 overflow-auto"><table className="data-table text-[13px]">{head([tx('Pixel set', '대상 픽셀'), tx('Period', '시점'), 'α', 'C min', tx('Mean', '평균'), tx('Median', '중앙값'), 'P95', tx('Pixels', '픽셀')])}
          <tbody>{f.sensitivity.map((r, i) => <tr key={i}><td>{r.mask}</td><td className="n">{r.period}</td><td className="n">{r.alpha}</td><td className="n">{r.cFloor}</td>{cell(r.mean)}{cell(r.median)}{cell(r.p95)}{cell(r.n, 0)}</tr>)}</tbody></table></div></details>}
    </Panel>
  );
}
