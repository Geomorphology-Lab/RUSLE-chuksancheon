import { useMemo, useState } from 'react';
import { EChart, type Option } from '@/charts/EChart';
import { base, legend, padStart, refLine, timeAxis, tipHead, tipRow, tooltip, valueAxis } from '@/charts/theme';
import { LayerStats, useCsv, useStudyMarks } from '@/components/common';
import { rText, useListedLayers } from '@/components/contract';
import { StatsTable } from '@/components/StatsTable';
import { CsvButton, Field, KeyValue, Loading, Note, PageHead, Panel, Segmented, Unavailable } from '@/components/ui';
import { rusle } from '@/config';
import { useAsync, useData, useDate, useGrid, useLayer } from '@/hooks/data';
import { useApp } from '@/hooks/store';
import { useTx } from '@/i18n';
import { LazyMap } from '@/maps/LazyMap';
import { Legend } from '@/maps/Legend';
import type { ConditionKey } from '@/types/data';
import { ErosionVersions } from './ErosionVersions';
import { day, isoDay, num } from '@/utils/format';
import { breakColors, breakIndex, SERIES } from '@/utils/palette';
import { pixelAreaHa } from '@/utils/raster';
import { commonMask, describe, type Stats } from '@/utils/stats';

const KEYS: ConditionKey[] = ['PRE', 'POST', 'AFTER', 'LATEST'];
type Mode = 'date' | 'fixed';
const scaled = (s: Stats, r: number): Stats => Object.fromEntries(Object.entries(s).map(([k, v]) => [k, k === 'n' ? v : v * r])) as unknown as Stats;

export default function Erosion() {
  const tx = useTx(), contract = useData().contract;
  if (!contract) return <Calculated />;
  return (
    <>
      <PageHead title={tx('Soil Erosion', '토양침식')} sub={tx('RUSLE estimates, A = R × K × LS × C × P, on the 20 m grid.', '20 m 격자의 RUSLE 추정치, A = R × K × LS × C × P.')} />
      <ErosionVersions />
      <Factors />
      <DeliveredR />
    </>
  );
}

/** Own calculation from the factor grids, for the demo package. */
function Calculated() {
  const tx = useTx(), d = useData(), [mode, setMode] = useState<Mode>('date'), [cell, setCell] = useState<[ConditionKey, ConditionKey]>(['LATEST', 'LATEST']);
  const fixed = d.rasters.rValue('', 'fixed'), grid = d.manifest.grid, cond = d.manifest.conditions;
  const okC = KEYS.filter((k) => cond[k] && d.rasters.available('c_factor', cond[k]!));
  const ready = okC.length > 0 && d.rasters.available('k_factor', 'static') && d.rasters.available('ls_factor', 'static');
  // A is linear in R, so one grid of K·LS·C·P per C date is enough for the whole matrix.
  const unit = useAsync(ready ? `${d.mode}|unit|${okC.map((k) => cond[k]).join()}` : null, async () => {
    const grids = await Promise.all(okC.map((k) => d.rasters.soilLoss(1, cond[k]!))), mask = commonMask(...grids);
    return { grids: Object.fromEntries(okC.map((k, i) => [k, grids[i]])), mask, stats: Object.fromEntries(okC.map((k, i) => [k, describe(grids[i], (j) => !!mask[j])])) } as { grids: Partial<Record<ConditionKey, Float32Array>>; mask: Uint8Array; stats: Partial<Record<ConditionKey, Stats | null>> };
  });
  const r = (k: ConditionKey) => (mode === 'fixed' ? fixed : cond[k] ? d.rasters.rValue(cond[k]!, 'date') : null);
  const at = (rk: ConditionKey, ck: ConditionKey): Stats | null => { const R = r(rk), s = unit.data?.stats[ck]; return R !== null && s ? scaled(s, R) : null; };
  const [rk, ck] = cell, matched = mode === 'fixed' || rk === ck, sel = at(rk, ck), ref = at('PRE', 'PRE');
  const layer = useLayer('rusle_a'), csv = useCsv(), R = r(rk), base1 = unit.data?.grids[ck], mask = unit.data?.mask;
  const values = useMemo(() => (base1 && mask && R !== null ? base1.map((v, i) => (mask[i] ? v * R : NaN)) : undefined), [base1, mask, R]);
  const change = sel && ref ? { abs: sel.mean - ref.mean, pct: ref.mean > 0 ? 100 * (sel.mean / ref.mean - 1) : NaN } : null;
  const area = sel && grid ? sel.n * pixelAreaHa(grid) : null;
  const rows = mode === 'fixed' ? (['PRE'] as ConditionKey[]) : KEYS;
  const colors = layer.breaks ? breakColors(layer) : null;

  return (
    <>
      <PageHead title={tx('Soil Erosion', '토양침식')} sub={tx('RUSLE estimates, A = R × K × LS × C × P, on the 20 m grid.', '20 m 격자의 RUSLE 추정치, A = R × K × LS × C × P.')}>
        <Segmented<Mode> label={tx('R mode', 'R 적용 방식')} value={mode} onChange={setMode} options={[{ value: 'date', label: tx('Variable R', '변동 R') }, { value: 'fixed', label: tx('Fixed R', '고정 R'), disabled: fixed === null }]} />
      </PageHead>
      <Note>{tx('These values are estimated potential soil loss from sheet and rill erosion. They are not measured erosion, sediment yield or stream sediment load.', '면상·세류 침식에 의한 잠재 토양유실량 추정치입니다. 실측 침식량, 토사유출량 또는 하천 유사량이 아닙니다.')}{fixed === null && <><br />{tx('Fixed R is off because no fixed R value has been supplied.', '고정 R 값이 제공되지 않아 고정 R 모드를 사용할 수 없습니다.')}</>}</Note>

      <div className="grid gap-3 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <Panel title={tx('R × C scenarios: mean soil loss', 'R × C 시나리오: 평균 토양유실량')} sub={tx('t ha⁻¹ yr⁻¹, over the pixels that are valid on every C date', 't ha⁻¹ yr⁻¹, 모든 C 시점에서 유효한 공통 픽셀 기준')}
          actions={<CsvButton disabled={!unit.data} onClick={() => csv(`rusle_matrix_${mode === 'fixed' ? 'fixed_R' : 'variable_R'}`, ['R_condition', 'C_condition', 'R_date', 'C_date', 'R', 'matched', 'mean', 'median', 'sd', 'min', 'max', 'p90', 'p95', 'valid_pixels'],
            rows.flatMap((x) => KEYS.map((y) => { const s = at(x, y); return [mode === 'fixed' ? 'FIXED' : x, y, mode === 'fixed' ? '' : cond[x], cond[y], r(x), mode === 'fixed' || x === y ? 'yes' : 'conditional scenario', ...(['mean', 'median', 'sd', 'min', 'max', 'p90', 'p95', 'n'] as const).map((k) => s?.[k])]; })), ['Unit: t ha-1 yr-1. Estimated potential soil loss (RUSLE), not measured.'])} />}>
          {unit.loading ? <Loading /> : !unit.data ? <Unavailable reason={tx('Needs R, K, LS and C.', 'R, K, LS, C 자료가 필요합니다.')} /> : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[30rem] border-separate border-spacing-0.5 text-center" data-testid="matrix">
                <thead><tr><td />{KEYS.map((k) => <th key={k} scope="col" className="px-1 pb-1 font-medium">C {k}<div className="num text-[11.5px] font-normal text-muted">{cond[k] ?? '–'}</div></th>)}</tr></thead>
                <tbody>
                  {rows.map((x) => (
                    <tr key={x}>
                      <th scope="row" className="whitespace-nowrap pr-2 text-left font-medium">R {mode === 'fixed' ? tx('fixed', '고정') : x}<div className="num text-[11.5px] font-normal text-muted">{num(r(x), 0)}</div></th>
                      {KEYS.map((y) => {
                        const s = at(x, y), on = x === rk && y === ck, off = mode !== 'fixed' && x !== y;
                        const c = s && colors ? colors[breakIndex(layer.breaks!, s.mean)] : null, dark = c && c[0] * 0.3 + c[1] * 0.59 + c[2] * 0.11 < 140;
                        return (
                          <td key={y} className="p-0">
                            <button type="button" disabled={!s} aria-pressed={on} onClick={() => setCell([x, y])} style={{ background: c ? `rgb(${c.join()})` : undefined, color: dark ? '#fff' : undefined }}
                              className={`num h-16 w-full border text-[1.1rem] ${on ? 'border-navy outline outline-2 outline-navy' : off ? 'border-dashed border-ink/50' : 'border-ink/60'}`}>
                              {num(s?.mean, 1)}<span className="block font-sans text-[11px]">{off ? tx('conditional', '조건부') : tx('matched', '동일 시점')}</span>
                            </button>
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
              <p className="mt-2 text-[12.5px] text-muted">{mode === 'fixed' ? tx('With one R for every date, differences come only from vegetation cover (C).', '모든 시점에 같은 R을 적용하므로 차이는 식생피복(C)에서만 발생합니다.') : tx('Dashed cells combine rainfall and cover from different periods. They are conditional scenarios, not conditions that occurred.', '점선 칸은 서로 다른 시기의 강우와 피복을 조합한 조건부 시나리오이며, 실제로 발생한 상태가 아닙니다.')}</p>
            </div>
          )}
          {sel && (
            <div className="mt-3 grid gap-x-6 gap-y-3 sm:grid-cols-2" data-testid="scenario-stats">
              <StatsTable s={sel} layer={layer} areaHa={area} />
              <div>
                <KeyValue rows={[
                  [tx('R applied', '적용 R'), num(R, 0), 'MJ mm ha⁻¹ h⁻¹ yr⁻¹'], [tx('C date', 'C 시점'), cond[ck] ?? '–'], ['P', num(d.rFactor?.p ?? rusle.p.default, 2)],
                  [tx('Change from PRE', 'PRE 대비 변화량'), num(change?.abs, 1, true), 't ha⁻¹ yr⁻¹'], [tx('Relative change', '상대 변화율'), num(change?.pct, 1, true), '%'],
                ]} />
                {!matched && <p className="mt-2 border-l-2 border-[#d9b44a] pl-2 text-[12.5px]">{tx(`Conditional scenario: rainfall of ${rk}, cover of ${ck}.`, `조건부 시나리오: 강우 ${rk}, 피복 ${ck}.`)}</p>}
              </div>
            </div>
          )}
        </Panel>
        <Panel flush title={`${tx('Soil loss map', '토양유실량 지도')}: R ${mode === 'fixed' ? tx('fixed', '고정') : rk} × C ${ck}`} sub={matched ? undefined : tx('Conditional scenario', '조건부 시나리오')}>
          {values ? <><LazyMap layerId="rusle_a" date={cond[ck]!} values={values} className="h-[27rem]" /><div className="border-t border-line p-3"><Legend layer={layer} /></div></> : <Unavailable />}
        </Panel>
      </div>

      <div className="grid gap-3 xl:grid-cols-2">
        <BySeverity values={values} />
        <History />
      </div>
      <Factors />
      <RInfo />
    </>
  );
}

function BySeverity({ values }: { values?: Float32Array }) {
  const tx = useTx(), layer = useLayer('burn_severity'), g = useGrid('burn_severity', 'static'), spec = useData().manifest.grid;
  const rows = useMemo(() => (g.data && values && spec ? (layer.classes ?? []).map((c) => ({ c, s: describe(values, (i) => g.data![i] === c.id) })) : null), [g.data, values, layer, spec]);
  return (
    <Panel title={tx('Selected scenario by burn severity', '선택 시나리오의 피해등급별 통계')} sub="t ha⁻¹ yr⁻¹">
      {!rows ? <Unavailable /> : (
        <div className="overflow-x-auto"><table className="data-table text-[13px]">
          <thead><tr><th>{tx('Class', '등급')}</th>{[tx('Mean', '평균'), tx('Median', '중앙값'), tx('SD', '표준편차'), 'P90', tx('Area (ha)', '면적 (ha)'), tx('Total (t yr⁻¹)', '총량 (t yr⁻¹)')].map((h) => <th key={h} className="!text-right">{h}</th>)}</tr></thead>
          <tbody>{rows.map(({ c, s }) => <tr key={c.id}><td><span className="mr-2 inline-block size-3 border border-ink/25 align-[-1px]" style={{ background: c.color }} />{tx(c)}</td><td className="n">{num(s?.mean, 1)}</td><td className="n">{num(s?.median, 1)}</td><td className="n">{num(s?.sd, 1)}</td><td className="n">{num(s?.p90, 1)}</td><td className="n">{num(s ? s.n * pixelAreaHa(spec!) : null, 1)}</td><td className="n">{num(s ? s.sum * pixelAreaHa(spec!) : null, 0)}</td></tr>)}</tbody>
        </table></div>
      )}
    </Panel>
  );
}

function History() {
  const tx = useTx(), d = useData(), marks = useStudyMarks(), csv = useCsv();
  const obs = useMemo(() => (d.indices?.observations ?? []).filter((o) => (typeof o.a === 'number' || typeof o.aFixed === 'number') && o.coverage >= d.minCoverage), [d]);
  const names = useMemo(() => [['a', tx('Variable R', '변동 R'), SERIES[0]], ['aFixed', tx('Fixed R', '고정 R'), SERIES[1]]] as const, [tx]);
  const option = useMemo<Option>(() => ({
    ...base, legend: legend(), grid: { left: 50, right: 20, top: 58, bottom: 28 }, xAxis: timeAxis(padStart), yAxis: valueAxis('A (t ha⁻¹ yr⁻¹)', { scale: false }),
    tooltip: { ...tooltip, trigger: 'axis', formatter: (ps: { seriesName: string; value: [number, number]; color: string }[]) => tipHead(isoDay(ps[0].value[0])) + ps.map((p) => tipRow(p.color, p.seriesName, num(p.value[1], 1))).join('') },
    series: names.filter(([k]) => obs.some((o) => typeof o[k] === 'number')).map(([k, name, color], i) => ({ type: 'line', name, color, symbolSize: 5, symbol: 'circle', lineStyle: { width: 2 }, data: obs.filter((o) => typeof o[k] === 'number').map((o) => [day(o.date), o[k]]), ...(i ? {} : { markLine: { silent: true, symbol: 'none', data: marks.map((m) => refLine(m.x, m.name)) } }) })),
  }), [obs, names, marks]);
  return (
    <Panel title={tx('Mean soil loss over time', '평균 토양유실량 시계열')} sub={tx('Mean of the pixels valid on each date, so valid areas differ slightly', '날짜별 유효 픽셀 평균이므로 유효 면적이 조금씩 다릅니다')} actions={<CsvButton disabled={!obs.length} onClick={() => csv('rusle_a_timeseries', ['date', 'coverage_pct', 'A_variable_R', 'A_fixed_R'], obs.map((o) => [o.date, o.coverage, o.a, o.aFixed]))} />}>
      {obs.length ? <EChart option={option} height={280} label={tx('Mean soil loss over time', '평균 토양유실량 시계열')} /> : <Unavailable />}
    </Panel>
  );
}

function Factors() {
  const tx = useTx(), date = useDate(), { layer: current, set } = useApp(), listed = useListedLayers();
  const items = listed.filter((l) => l.group === 'erosion'), id = items.some((l) => l.id === current) ? current : (items.find((l) => l.id === 'c_factor') ?? items[0])?.id ?? 'c_factor', layer = useLayer(id);
  return (
    <div className="grid gap-3 lg:grid-cols-[minmax(0,65fr)_minmax(0,35fr)]">
      <Panel flush title={`${tx('Factor and change maps', '인자 및 변화 지도')}${layer.temporal === 'static' ? '' : ` · ${date}`}`} actions={<Field label={tx('Layer', '레이어')}><select className="control" value={id} onChange={(e) => set({ layer: e.target.value })}>{items.map((l) => <option key={l.id} value={l.id}>{tx(l.title)}</option>)}</select></Field>}>
        <LazyMap layerId={id} date={date} className="h-[25rem]" />
      </Panel>
      <Panel title={tx(layer.title)}><LayerStats id={id} date={date} /><Legend className="mt-3" layer={layer} />{layer.note && <p className="mt-2 text-[12.5px] text-muted">{tx(layer.note)}</p>}</Panel>
    </div>
  );
}

/** R of the delivered scenarios. The recomputed fixed R is a check and is not applied anywhere. */
function DeliveredR() {
  const tx = useTx(), r = useData().rFactor;
  return (
    <Panel flush title={tx('Rainfall erosivity used', '적용한 강우침식능인자')} sub={r?.method ?? undefined}>
      {!r?.delivered?.length ? <Unavailable /> : (
        <div className="overflow-x-auto"><table className="data-table text-[13px]" data-testid="r-table">
          <thead><tr><th>{tx('Layer', '레이어')}</th><th>{tx('R type', 'R 종류')}</th><th className="!text-right">R</th><th>{tx('Unit', '단위')}</th><th>{tx('Period', '산정 기간')}</th></tr></thead>
          <tbody>
            {r.delivered.map((x) => <tr key={x.name.en}><td>{tx(x.name)}</td><td>{rText(x.source, tx)}</td><td className="n">{num(x.value, 2)}{x.uniform ? '' : ` (${tx('median', '중앙값')})`}</td><td className="num">{x.unit}</td><td className="num">{x.period ?? '–'}</td></tr>)}
            {typeof r.fixedCheck === 'number' && <tr className="text-muted"><td>{tx('Fixed R, recomputed', '고정 R 재계산')}</td><td>{tx('Quality check only, not applied', '검증용이며 계산에 사용하지 않음')}</td><td className="n">{num(r.fixedCheck, 2)}</td><td className="num">{r.fixed?.unit}</td><td className="num">{r.fixed?.period ?? '–'}</td></tr>}
          </tbody>
        </table></div>
      )}
    </Panel>
  );
}

function RInfo() {
  const tx = useTx(), r = useData().rFactor;
  return (
    <Panel title={tx('Rainfall erosivity used', '적용한 강우침식능인자')} sub="MJ mm ha⁻¹ h⁻¹ yr⁻¹">
      {!r ? <Unavailable /> : (
        <div className="overflow-x-auto"><table className="data-table text-[13px]">
          <thead><tr><th>{tx('Condition', '조건')}</th><th>{tx('Date', '날짜')}</th><th className="!text-right">R</th><th>{tx('Period', '산정 기간')}</th><th>{tx('Method', '산정 방법')}</th></tr></thead>
          <tbody>
            {KEYS.map((k) => { const c = r.conditions[k]; return <tr key={k}><td>{k}</td><td className="num">{c?.date ?? '–'}</td><td className="n">{num(c?.value, 0)}</td><td>{c?.period ?? '–'}</td><td>{r.method ?? '–'}</td></tr>; })}
            <tr><td>{tx('Fixed', '고정')}</td><td>–</td><td className="n">{num(r.fixed?.value, 0)}</td><td>{r.fixed?.period ?? '–'}</td><td>{r.fixed?.value ? (r.fixed.source ?? '–') : tx('Data unavailable', '자료 없음')}</td></tr>
          </tbody>
        </table></div>
      )}
    </Panel>
  );
}
