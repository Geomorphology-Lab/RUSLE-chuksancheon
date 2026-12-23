import { useMemo } from 'react';
import { qaqc } from '@/config';
import { useData } from '@/hooks/data';
import { useApp } from '@/hooks/store';
import { useTx, type Tx } from '@/i18n';
import type { Layer, MethodVersion, ModelRole, QualityMode, RFactorFile } from '@/types/data';
import { daysBetween, NONE, num } from '@/utils/format';
import { assetKey } from '@/utils/raster';
import { baseVariable } from '@/services/contract/methods';
import { Field, KeyValue } from './ui';

export const roleText = (r: ModelRole, tx: Tx) => ({ primary: tx('Primary', '기본'), legacy: tx('Legacy', '과거 버전'), sensitivity: tx('Sensitivity', '민감도'), unresolved: tx('Unresolved', '미확정') })[r];
const ROLE_STYLE: Record<ModelRole, string> = { primary: 'border-teal bg-teal-soft text-teal', legacy: 'border-muted/50 bg-sunken text-muted', sensitivity: 'border-[#4a6fa5] bg-[#e9eff8] text-[#2c4a78]', unresolved: 'border-[#d9b44a] bg-[#fff6dc] text-demo-ink' };
const tag = 'inline-block whitespace-nowrap rounded-sm border px-1.5 text-[11.5px] leading-[1.35rem]';

/** Scientific priority. Shown apart from the file check, because neither follows from the other. */
export function RoleBadge({ role }: { role: ModelRole }) {
  const tx = useTx();
  return <span className={`${tag} ${ROLE_STYLE[role]}`} data-testid="role">{roleText(role, tx)}</span>;
}

export const qualityText = (q: string | null, tx: Tx) => (q === null ? NONE : ({ validated: tx('Checks passed', '검증 통과'), validated_low_coverage: tx('Low valid area', '유효면적 부족'), alternative_version: tx('Alternative version', '대체 버전') }[q] ?? q));
export function QualityBadge({ status }: { status: string | null }) {
  const tx = useTx(), warn = status !== 'validated' && status !== null;
  return <span className={`${tag} ${warn ? 'border-[#d9b44a] bg-[#fff6dc] text-demo-ink' : 'border-line bg-panel text-muted'}`} data-testid="quality">{qualityText(status, tx)}</span>;
}

/** Who produced a result. Existing research results and later pipeline products are never labelled alike. */
export const isExtension = (origin: string | null | undefined) => !!origin && origin.startsWith('derived_extension');
export const originText = (o: string | null | undefined, tx: Tx) => (!o ? NONE : /^existing_research/.test(o) ? tx('Research archive', '기존 연구 결과') : /^existing_recon/.test(o) ? tx('Research result, reproduced', '기존 연구 재현') : /^derived_from/.test(o) ? tx('Derived from the archive', '기존 결과에서 파생') : /^derived_recomp/.test(o) ? tx('Recalculated by the pipeline', '파이프라인 재계산') : isExtension(o) ? tx('Pipeline extension', '파이프라인 확장') : o);
export function OriginBadge({ origin }: { origin: string | null | undefined }) {
  const tx = useTx();
  return origin ? <span className={`${tag} ${isExtension(origin) ? 'border-[#7b5ea7] bg-[#f2ecfa] text-[#553b80]' : 'border-line bg-panel text-muted'}`} data-testid="origin">{originText(origin, tx)}</span> : null;
}

export function useMethods(): MethodVersion[] { return useData().contract?.methods ?? []; }
export function useMethodOf(layer: Layer | undefined): MethodVersion | undefined { const all = useMethods(); return all.find((m) => m.id === layer?.method); }

/** Layers in the lists: without the coefficient versions that the version filter hides. */
export function useListedLayers(): Layer[] {
  const d = useData(), pick = d.contract?.view.method ?? null;
  return useMemo(() => d.manifest.layers.filter((l) => !l.method || !pick || l.method === pick), [d, pick]);
}

export function MethodSelect() {
  const tx = useTx(), d = useData(), set = useApp((s) => s.set), all = useMethods();
  if (!all.length) return null;
  return (
    <Field label={tx('RUSLE version', 'RUSLE 방법 버전')}>
      <select className="control max-w-56" value={d.contract!.view.method ?? 'all'} data-testid="method-select" onChange={(e) => set({ method: e.target.value })}>
        <option value="all">{all.some((m) => m.role === 'primary') ? tx('All versions', '전체 버전') : tx('None (default pending)', '없음 (기본 미확정)')}</option>
        {all.map((m) => <option key={m.id} value={m.id}>{m.label} · {roleText(m.role, tx)}</option>)}
      </select>
    </Field>
  );
}

export const qualityModeText = (q: QualityMode, tx: Tx) => ({ research: `${tx('Research', '연구 기준')} ≥ ${qaqc.minimumValidBasinCoveragePct}%`, strict: `${tx('Strict', '엄격 기준')} ≥ ${qaqc.strictValidBasinCoveragePct}%`, all: tx('All observations', '전체 관측') })[q];

/** Series and quality rule: they decide which dates every page offers. */
export function ViewControls() {
  const tx = useTx(), c = useData().contract, set = useApp((s) => s.set);
  if (!c) return null;
  return (
    <>
      <Field label={tx('Series', '시계열')}>
        <select className="control max-w-60" value={c.view.series} data-testid="series-select" onChange={(e) => set({ series: e.target.value, date: null })}>
          {c.series.map((s) => <option key={s.id} value={s.id} disabled={!s.count}>{tx(s.title)} ({s.count})</option>)}
        </select>
      </Field>
      <Field label={tx('Valid area', '유효면적')}>
        <select className="control" value={c.view.quality} data-testid="quality-select" onChange={(e) => set({ quality: e.target.value as QualityMode })}>
          {(['research', 'strict', 'all'] as const).map((q) => <option key={q} value={q}>{qualityModeText(q, tx)}</option>)}
        </select>
      </Field>
      <MethodSelect />
    </>
  );
}

/** Counts that keep the list of scenes and the list of accepted scenes apart. */
export function useSceneCounts() {
  const c = useData().contract;
  return useMemo(() => {
    if (!c) return null;
    const s = c.scenes.filter((x) => x.series === c.view.series);
    return { total: s.length, research: s.filter((x) => x.research).length, strict: s.filter((x) => x.strict).length, empty: s.filter((x) => !x.hasData).length, latest: s.at(-1)?.date ?? null, latestValid: s.filter((x) => x.research).at(-1)?.date ?? null };
  }, [c]);
}

/** Observation period, last record and processing time. A page must not suggest that the data reach today. */
export function CoverageLine() {
  const tx = useTx(), d = useData(), n = useSceneCounts(), v = d.manifest.coverage;
  if (!n || !v) return null;
  const at = v.rainLast?.replace('T', ' ').slice(0, 16), age = v.satelliteLast && d.manifest.generatedAt ? daysBetween(v.satelliteLast, d.manifest.generatedAt.slice(0, 10)) : null;
  return (
    <p className="text-[12.5px] text-muted" data-testid="coverage-line">
      {tx('Satellite', '위성')} <span className="num">{v.satelliteFirst} – {v.satelliteLast}</span> ({tx(`${n.research} of ${n.total} scenes usable`, `${n.total}개 장면 중 ${n.research}개 사용`)}) · {tx('Rainfall', '강수')} <span className="num">{v.rainFirst?.slice(0, 10)} – {at}</span> KST · {tx('Processed', '처리')} <span className="num">{d.manifest.generatedAt?.slice(0, 10) ?? NONE}</span>
      {age !== null && <> · {tx(`The newest scene was ${age} days old when the package was made. It is not updated automatically.`, `패키지 생성 시점에 가장 최근 장면은 ${age}일 전 관측입니다. 자동 갱신되지 않습니다.`)}</>}
    </p>
  );
}

/** General definitions. Coefficients are never written here; they come from the package or the private configuration. */
const FORMULA: Record<string, string> = {
  NDVI: '(NIR − red) / (NIR + red)', NDMI: '(NIR − SWIR1) / (NIR + SWIR1)', NBR: '(NIR − SWIR2) / (NIR + SWIR2)', dNDVI: 'NDVI − same-month baseline', dNDMI: 'NDMI − same-month baseline', dNBR_raw: 'NBR(PRE) − NBR(POST)', dNBR: 'dNBR − offset',
  NDVI_baseline: 'median(NDVI, same month, 2019–2024)', NDMI_baseline: 'median(NDMI, same month, 2019–2024)', C: 'exp(−α · NDVI / (β − NDVI))', A: 'R × K × LS × C × P', A_fixed: 'R × K × LS × C × P', A_dynamic: 'R × K × LS × C × P', A_event: 'Σ EI30 × K × LS × C(t)', A_ratio: 'A(t2) / A(t1)', delta_A: 'A(t2) − A(t1)',
  R: 'Σ E × I30', CVD: '∫ max(0, −ΔNDVI) dt', CMD: '∫ max(0, −ΔNDMI) dt', northness: 'cos(aspect)', eastness: 'sin(aspect)', TWI: 'ln(a / tan β)',
};
const SOURCE: Record<string, [string, string]> = {
  imagery: ['Sentinel-2 L2A', 'Sentinel-2 L2A'], vegetation: ['Sentinel-2 L2A', 'Sentinel-2 L2A'], wildfire: ['Sentinel-2 L2A, before and after the fire', 'Sentinel-2 L2A, 산불 전후'], erosion: ['RUSLE factors of the study', '연구 RUSLE 인자'], terrain: ['Terrain and land data of the study', '연구 지형·임상 자료'],
};
/** Notes may name a working file of the analysis. Its folder says nothing to a reader. */
const withoutLocation = (s: string) => s.replace(/(?:[\w.-]+\/){2,}([\w.-]+)/g, '$1');
const R_TEXT: Record<string, [string, string]> = { fixed844: ['Fixed, long-term mean, AWS 844', '고정, 장기평균, AWS 844'], dynamic844: ['Dynamic, before each image, AWS 844', '변동, 영상 직전 기간, AWS 844'], idw: ['Dynamic, before each image, interpolated between stations', '변동, 영상 직전 기간, 관측소 간 보간'], event: ['Single events, AWS 844', '개별 강우사상, AWS 844'], other: ['See notes', '비고 참조'] };
/** 'Preceding n days', with n from the package. */
export const windowText = (f: RFactorFile | null, tx: Tx) => (f?.windowDays ? tx(`Preceding ${f.windowDays} days`, `직전 ${f.windowDays}일`) : tx('Preceding 12 months', '직전 12개월'));
export const rText = (s: string | undefined, tx: Tx) => (s && R_TEXT[s] ? tx(...R_TEXT[s]) : NONE);
export const coefficients = (m: MethodVersion): [string, string][] => [['α', m.alpha], ['β', m.beta], ['C min', m.cFloor], ['C max', m.cMax]].map(([k, v]) => [k as string, v === null ? NONE : String(v)]);

/** Where a map comes from and how far it can be trusted. */
export function LayerInfo({ layer, date }: { layer: Layer; date: string }) {
  const tx = useTx(), d = useData(), key = assetKey(layer, date), e = layer.entries?.[key], m = useMethodOf(layer), g = d.manifest.grid;
  if (!layer.entries) return <p className="text-muted">{layer.unavailableReason ?? tx('The package has no file for this layer.', '패키지에 이 레이어의 파일이 없습니다.')}</p>;
  if (!e) return <NearestDate layer={layer} date={date} />;
  const n = e.basinValidPixels, scene = d.contract?.scenes.find((s) => s.date === date && s.series === e.series), numeric = !!layer.asset?.files[key];
  return (
    <div data-testid="layer-info">
      <div className="mb-1.5 flex flex-wrap gap-1.5"><QualityBadge status={e.quality} />{m && <RoleBadge role={m.role} />}<OriginBadge origin={e.origin} /></div>
      <KeyValue rows={[
        [tx('Source', '자료'), SOURCE[layer.group] ? tx(...SOURCE[layer.group]) : tx(...(SOURCE.erosion))],
        ...(layer.variable && FORMULA[baseVariable(layer.variable)] ? [[tx('Formula', '산정식'), FORMULA[baseVariable(layer.variable)]] as [string, string]] : []),
        ...(layer.rSource ? [[tx('R type', 'R 종류'), rText(layer.rSource, tx)] as [string, string]] : []),
        ...(e.r !== null ? [['R', num(e.r, 0), 'MJ mm ha⁻¹ h⁻¹'] as [string, string, string]] : []),
        ...(m ? [[tx('Method version', '방법 버전'), m.label], ...coefficients(m)] as [string, string][] : []),
        ...(e.origin ? [[tx('Produced by', '산출 구분'), originText(e.origin, tx)]] as [string, string][] : []), ...(e.processed ? [[tx('Processed', '처리일'), e.processed]] as [string, string][] : []),
        [tx('Date or period', '관측일·기간'), e.date ?? (e.periodStart ? `${e.periodStart} – ${e.periodEnd}` : tx('Static', '고정'))],
        [tx('Unit', '단위'), layer.unit ?? NONE], [tx('Resolution', '해상도'), g ? String(g.transform[0]) : NONE, 'm'],
        [tx('Valid basin pixels', '유역 유효 픽셀'), numeric ? num(n, 0) : NONE], [tx('Valid basin area', '유역 유효면적 비율'), scene?.coverage != null ? num(scene.coverage, 1) : n !== null && g && numeric ? num((100 * n) / g.basinPixels, 1) : NONE, '%'],
        [tx('Processing version', '처리 버전'), String((d.documents['metadata/version.json'] as { pipeline_version?: string } | undefined)?.pipeline_version ?? NONE)], [tx('Layer ID', '레이어 ID'), <span key="id" className="break-all">{e.id}</span>],
      ]} />
      {!numeric && <p className="mt-2 text-[12.5px] text-muted">{tx('Display image only. Pixel values and statistics are not available.', '표시 전용 영상입니다. 픽셀 조회와 통계를 제공하지 않습니다.')}</p>}
      {e.notes && d.mode === 'private' && <p className="mt-2 break-words text-[12.5px] text-muted">{withoutLocation(e.notes)}</p>}
    </div>
  );
}

/** Offers the closest date that has this layer instead of silently showing another one. */
export function NearestDate({ layer, date }: { layer: Layer; date: string }) {
  const tx = useTx(), d = useData(), set = useApp((s) => s.set), offered = new Set(d.manifest.dates.map((x) => x.date));
  const have = Object.keys(layer.entries ?? {}).filter((k) => offered.has(k)), near = have.sort((a, b) => Math.abs(daysBetween(date, a)) - Math.abs(daysBetween(date, b)))[0];
  if (!near) return <p className="text-muted">{tx('No date of the current selection has this layer.', '현재 선택 조건에서 이 레이어가 있는 날짜가 없습니다.')}</p>;
  return <p className="text-[12.5px] text-muted">{tx(`This layer exists on ${have.length} of the listed dates.`, `목록의 날짜 중 ${have.length}개에 이 레이어가 있습니다.`)} <button type="button" className="pointer-events-auto text-teal underline underline-offset-2" onClick={() => set({ date: near })} data-testid="nearest">{tx(`Go to ${near}`, `${near}로 이동`)}</button></p>;
}

/** The state of the RUSLE default, and the versions to choose from. */
export function MethodTable({ children }: { children?: React.ReactNode }) {
  const tx = useTx(), d = useData(), set = useApp((s) => s.set), all = useMethods(), pick = d.contract?.view.method ?? null;
  const count = (id: string) => d.manifest.layers.filter((l) => l.method === id && l.group !== 'internal').reduce((n, l) => n + Object.keys(l.entries ?? {}).length, 0);
  return (
    <>
      <div className="overflow-x-auto"><table className="data-table text-[13px]" data-testid="methods">
        <thead><tr><th>{tx('Version', '버전')}</th><th>{tx('Role', '역할')}</th>{['α', 'β', 'C min', 'C max'].map((h) => <th key={h} className="!text-right">{h}</th>)}<th className="!text-right">{tx('Maps', '지도 수')}</th><th>{tx('Role set by', '역할 근거')}</th><th /></tr></thead>
        <tbody>{all.map((m) => (
          <tr key={m.id} className={m.id === pick ? 'bg-teal-soft/50' : ''}>
            <td className="font-medium">{m.label}{m.version !== m.label && m.source === 'package' && <span className="num block text-[11.5px] font-normal text-muted">{m.version}</span>}</td><td><RoleBadge role={m.role} /></td>{coefficients(m).map(([k, v]) => <td key={k} className="n">{v}</td>)}<td className="n">{count(m.id)}</td>
            <td className="min-w-56 text-[12.5px] text-muted">{{ package: tx('Data package', '데이터 패키지'), 'study-config': tx('Private study configuration', '비공개 연구 설정'), none: tx('Not stated', '표기 없음') }[m.source]}{m.note && d.mode === 'private' && <><br />{m.note}</>}</td>
            <td className="text-right"><button type="button" className="btn" aria-pressed={m.id === pick} onClick={() => set({ method: m.id === pick ? 'all' : m.id })}>{m.id === pick ? tx('Clear', '선택 해제') : tx('Show', '보기')}</button></td>
          </tr>
        ))}</tbody>
      </table></div>
      {children}
    </>
  );
}
