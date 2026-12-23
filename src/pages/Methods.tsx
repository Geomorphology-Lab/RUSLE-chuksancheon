import { useMemo, useState } from 'react';
import { MethodTable, qualityText, useSceneCounts } from '@/components/contract';
import { useCsv } from '@/components/common';
import { CsvButton, KeyValue, PageHead, Panel, Segmented } from '@/components/ui';
import { methods as configured, project, publication, qaqc, rusle } from '@/config';
import { useData } from '@/hooks/data';
import { useTx } from '@/i18n';
import type { MethodEntry } from '@/types/data';
import { NONE, num } from '@/utils/format';

export default function Methods() {
  const tx = useTx(), d = useData(), m: Record<string, MethodEntry> = { ...(configured as unknown as Record<string, MethodEntry>), ...d.study?.methods };
  const hidden = tx('Not public', '비공개'), offset = d.study?.qaqc?.dnbr?.reportedOffset;
  // A package can hold several coefficient versions, so the formula shows numbers only for the selected one.
  const version = d.contract?.methods.find((x) => x.id === d.contract!.view.method);
  const c = (d.contract ? { alpha: version?.alpha, beta: version?.beta, min: version?.cFloor, max: version?.cMax } : (m.c_factor?.parameters ?? {})) as Record<string, number | null | undefined>, q = (m.r_factor?.parameters ?? {}) as Record<string, number | undefined>, band = m.nir_band;
  const nir = (k: string) => (typeof band?.[k] === 'string' && /^B/.test(band[k] as string) ? (band[k] as string) : 'NIR');
  const deficit = (d.documents['metadata/methods.json'] as Doc | undefined)?.methods?.some((x) => x.topic === 'vegetation_moisture_deficit' && x.status.startsWith('confirmed'));
  const formulas: [string, string, string][] = [
    ['NDVI', `(${nir('ndvi')} − B4) / (${nir('ndvi')} + B4)`, 'nir_band'], ['NDMI', `(${nir('ndmi')} − B11) / (${nir('ndmi')} + B11)`, 'nir_band'], ['NBR', `(${nir('nbr')} − B12) / (${nir('nbr')} + B12)`, 'nir_band'],
    [tx('Corrected dNBR', '보정 dNBR'), `NBR(PRE) − NBR(POST) ${m.dnbr_offset_operation?.operation === 'add' ? '+' : '−'} ${offset ?? 'offset'}`, 'dnbr_offset_operation'],
    [tx('C factor', 'C 인자'), `exp(−${c.alpha ?? 'α'} · NDVI / (${c.beta ?? 'β'} − NDVI)), ${c.min ?? 'C_min'} ≤ C ≤ ${c.max ?? 'C_max'}`, 'c_factor'],
    [tx('R factor', 'R 인자'), d.synthetic ? tx('Synthetic', '합성값') : `${tx('Σ E × I30 of erosive events in the window before the image', '영상일 이전 산정 기간의 침식성 강우사상 E × I30 합')}${q.windowDays ? ` (${q.windowDays} d)` : ''}`, 'r_factor'],
    [tx('Soil loss', '토양유실량'), 'A = R × K × LS × C × P, P = 1', ''], [tx('Anomaly', '편차'), tx('Value − pixel median of the same month, 2019–2024', '값 − 픽셀별 동월 중앙값 (2019–2024)'), ''],
    [tx('Cumulative deficit', '누적 결손'), d.synthetic ? tx('Synthetic definition', '합성 정의') : d.contract ? '∫ max(0, −ΔNDVI) dt' : tx('Not confirmed', '확인되지 않음'), 'cumulative_deficit'],
  ];
  const sources: [string, string, string][] = d.synthetic ? [[tx('Demo generator', '데모 생성기'), tx('Every map, series, site and record', '모든 지도, 시계열, 지점, 기록'), tx('Synthetic, no observations', '합성 자료, 관측값 없음')]] : [
    ['Sentinel-2 L2A', tx('NDVI, NDMI, NBR, C, burn severity', 'NDVI, NDMI, NBR, C, 피해등급'), 'Copernicus / Google Earth Engine'],
    [`${project.weatherStation.network} ${project.weatherStation.id}`, tx('Rainfall, R factor', '강수, R 인자'), tx('Korea Meteorological Administration', '기상청')],
    [tx('Study archive', '연구 보관 자료'), tx('DEM, terrain, K, LS, forest type, field data', 'DEM, 지형, K, LS, 임상, 현장 자료'), tx('Research group', '연구진')],
  ];
  return (
    <>
      <PageHead title={tx('Data & Methods', '자료 및 방법')} sub={tx('Where the values come from, how they are calculated and which checks they passed.', '자료 출처, 산정 방법, 품질검증 결과입니다.')} />
      <div className="grid gap-3 xl:grid-cols-2">
        <Panel title={tx('Dataset', '자료')}>
          <KeyValue rows={[
            [tx('Source', '자료원'), { demo: tx('Demo (synthetic)', '데모 (합성)'), production: tx('Production (approved data)', '운영 (승인 자료)'), private: tx('Private research data (this computer only)', '비공개 연구자료 (이 컴퓨터 전용)') }[d.mode]], [tx('Status', '상태'), d.manifest.status === 'ready' ? tx('Loaded', '불러옴') : tx('Not connected', '미연결')],
            [tx('Generated', '생성 시각'), d.manifest.generatedAt?.slice(0, 16).replace('T', ' ') ?? NONE], [tx('Latest valid observation', '최근 유효 관측'), d.manifest.latestValid ?? NONE],
            [tx('Grid', '격자'), d.manifest.grid ? `${d.manifest.grid.width} × ${d.manifest.grid.height}, ${d.manifest.grid.transform[0]} m, ${d.manifest.grid.crs}` : NONE], [tx('Basin area', '유역 면적'), num(d.manifest.grid?.basinAreaKm2, 2), 'km²'],
          ]} />
          {d.issues.length > 0 && <div className="mt-3 text-[13px]"><h3 className="font-medium">{tx('Package entries that could not be used', '사용하지 못한 패키지 항목')}</h3><ul className="ml-4 list-disc text-muted">{d.issues.slice(0, 20).map((x) => <li key={x}>{x}</li>)}</ul></div>}
        </Panel>
        <Panel flush title={tx('Data sources', '자료 출처')}>
          <table className="data-table text-[13px]"><thead><tr><th>{tx('Source', '자료')}</th><th>{tx('Used for', '용도')}</th><th>{tx('Provider', '제공')}</th></tr></thead><tbody>{sources.map((r) => <tr key={r[0]}>{r.map((x) => <td key={x}>{x}</td>)}</tr>)}</tbody></table>
        </Panel>
      </div>
      <Panel flush title={tx('Calculation', '산정식')} sub={d.synthetic ? tx('The demo uses placeholder methods, not those of the study.', '데모는 연구 방법이 아닌 임시 방법을 사용합니다.') : d.study ? tx('Parameters come from the private study configuration on this computer.', '계수는 이 컴퓨터의 비공개 연구 설정에서 읽습니다.') : tx('Published equations. The parameters of the study are not public.', '공개된 식입니다. 연구에 적용한 계수는 공개하지 않습니다.')}>
        <div className="overflow-x-auto"><table className="data-table text-[13px]"><thead><tr><th>{tx('Quantity', '항목')}</th><th>{tx('Formula', '산정식')}</th><th>{tx('Status', '확인')}</th><th>{tx('Basis', '근거')}</th></tr></thead>
          <tbody>{formulas.map(([k, f, gate]) => { const g = gate ? m[gate] : undefined; return <tr key={k}><td className="whitespace-nowrap font-medium">{k}</td><td className="num text-[12.5px]">{f}</td><td className="whitespace-nowrap">{!gate ? NONE : gate === 'c_factor' && d.contract ? (version ? version.label : tx('By version, see below', '버전별, 아래 표 참조')) : gate === 'cumulative_deficit' && deficit ? tx('Confirmed', '확인됨') : d.synthetic ? tx('Placeholder', '임시') : g?.verified ? tx('Confirmed', '확인됨') : gate === 'cumulative_deficit' ? tx('Not confirmed', '미확인') : hidden}</td><td className="min-w-64 text-[12.5px] text-muted">{gate === 'c_factor' && d.contract ? (version?.note ?? NONE) : (g?.evidence ?? NONE)}</td></tr>; })}</tbody></table></div>
      </Panel>
      <div className="grid gap-3 xl:grid-cols-2">
        <Panel title={tx('Quality rules', '품질 기준')}>
          <KeyValue rows={[
            ['CRS', qaqc.crs], [tx('Pixel size', '해상도'), String(qaqc.resolutionM), 'm'], [tx('Scene classes kept (SCL)', '사용 SCL 등급'), qaqc.sclValidClasses.join(', ')], ['Cloud Score+ (cs_cdf)', `≥ ${qaqc.cloudScorePlus.minimum.toFixed(2)}`],
            [tx('Minimum valid basin area', '최소 유효 유역면적'), String(qaqc.minimumValidBasinCoveragePct), '%'], [tx('Baseline', '기준기간'), `${qaqc.baseline.startYear}–${qaqc.baseline.endYear}`], [tx('Baseline: minimum years per pixel', '기준: 픽셀당 최소 연수'), d.study?.qaqc?.baseline?.minimumYears == null ? hidden : String(d.study.qaqc.baseline.minimumYears)],
            [tx('dNBR offset', 'dNBR 보정값'), offset == null ? hidden : String(offset)], [tx('Severity classes', '피해등급 기준'), 'FIREMON'], ['P', `${rusle.p.default} (${tx('no support practice', '보전관리 없음')})`],
          ]} />
        </Panel>
        <Panel title={tx('Publication settings', '공개 설정')} sub={tx('What a public production build may contain', '공개 운영 빌드에 포함할 수 있는 자료')}>
          <KeyValue rows={[
            [tx('Research data approved', '연구자료 공개 승인'), publication.productionApproved ? tx('Yes', '예') : tx('No', '아니요')], [tx('Site coordinates', '지점 좌표'), { exact: tx('Exact', '정확'), generalized: tx('Generalised', '일반화'), hidden: tx('Hidden', '비공개') }[publication.siteCoordinates] ?? publication.siteCoordinates],
            ...([['microbialData', 'Microbial data', '미생물 자료'], ['fieldPhotos', 'Field photos', '현장 사진'], ['surveyRecords', 'Survey records', '조사 기록'], ['geotiffDownloads', 'GeoTIFF downloads', 'GeoTIFF 내려받기']] as const).map(([k, en, ko]): [string, string] => [tx(en, ko), publication[k] ? tx('Published', '공개') : tx('Not published', '비공개')]),
          ]} />
        </Panel>
      </div>
      <Delivered />
      <Layers />
      <Qa />
      {d.mode === 'private' && Object.keys(d.documents).length > 0 && <Panel title={tx('Package metadata', '패키지 메타데이터')} sub={tx('As delivered', '전달된 원문')}>{Object.entries(d.documents).map(([k, v]) => <details key={k} className="border-b border-line py-1 last:border-0"><summary className="num">{k}</summary><pre className="num max-h-96 overflow-auto bg-sunken p-2 text-[12px]">{JSON.stringify(v, null, 2)}</pre></details>)}</Panel>}
    </>
  );
}

interface Doc { counts?: { layers?: number; sentinel2?: Record<string, number> }; categories?: Record<string, { item: string; status: string; reason?: string | null }[]>; methods?: { id: string; topic: string; status: string; description: string }[]; layer_validation?: Record<string, unknown>; science_checks?: { check_id: string; group: string; passed: boolean; criterion: string }[]; dataset_version?: string; pipeline_version?: string }

/** Coverage, reconstruction status and checks of a contract package. */
function Delivered() {
  const tx = useTx(), d = useData(), n = useSceneCounts(), doc = (k: string) => (d.documents[k] ?? {}) as Doc;
  if (!d.contract || !n) return null;
  const v = doc('metadata/version.json'), checks = doc('metadata/quality.json').science_checks ?? [], methods = doc('metadata/methods.json').methods ?? [], items = Object.values(doc('manifest/availability.json').categories ?? {}).flat();
  const absent = items.filter((i) => i.status === 'missing' || i.status === 'restricted' || i.status === 'available_in_archive_only'), quality = new Map<string, number>();
  let layers = 0, values = 0;
  for (const l of d.manifest.layers) if (l.group !== 'internal') for (const [k, e] of Object.entries(l.entries ?? {})) { layers++; if (l.asset?.files[k]) values++; if (e.quality) quality.set(e.quality, (quality.get(e.quality) ?? 0) + 1); }
  const status: Record<string, string> = { confirmed_code: tx('Confirmed from code', '코드로 확인'), confirmed_numeric: tx('Confirmed by recalculation', '재계산으로 확인'), partially_reconstructed: tx('Partly reconstructed', '부분 재구성'), documented_only: tx('Documented only', '문서만 확인') };
  const missing: Record<string, string> = { missing: tx('Missing', '없음'), restricted: tx('Restricted', '제한'), available_in_archive_only: tx('Archive only', '보관소에만 있음') };
  return (
    <>
      <div className="grid gap-3 xl:grid-cols-2">
        <Panel title={tx('Data quality', '자료 품질')} sub={tx(d.contract.series.find((s) => s.id === d.contract!.view.series)!.title)}>
          <div data-testid="data-quality"><KeyValue rows={[
            [tx('Observation coverage', '관측 기간'), `${d.manifest.coverage?.satelliteFirst ?? NONE} – ${d.manifest.coverage?.satelliteLast ?? NONE}`],
            [tx('Valid scene count', '유효 장면 수'), `${n.research} / ${n.total}`], [tx(`Scenes with at least ${qaqc.strictValidBasinCoveragePct}% valid area`, `유효면적 ${qaqc.strictValidBasinCoveragePct}% 이상 장면`), `${n.strict} / ${n.total}`], [tx('Scenes without any valid pixel', '유효 픽셀이 없는 장면'), String(n.empty)],
            [tx('Latest acquisition', '최근 촬영'), n.latest ?? NONE], [tx('Latest valid observation', '최근 유효 관측'), n.latestValid ?? NONE],
            [tx('Data completeness', '자료 완결성'), num((100 * n.research) / Math.max(1, n.total), 1), '%'],
            [tx('Rainfall record', '강수 기록'), `${d.manifest.coverage?.rainFirst?.slice(0, 10) ?? NONE} – ${d.manifest.coverage?.rainLast?.replace('T', ' ').slice(0, 16) ?? NONE} KST`],
            [tx('Algorithm reconstruction', '알고리즘 재현'), `${methods.filter((x) => x.status.startsWith('confirmed')).length} / ${methods.length} ${tx('confirmed', '확인')}`],
            [tx('Validation', '검증'), `${checks.filter((x) => x.passed).length} / ${checks.length} ${tx('checks passed', '항목 통과')}`],
            [tx('Data processing version', '자료 처리 버전'), `${v.dataset_version ?? NONE}, ${tx('pipeline', '파이프라인')} ${v.pipeline_version ?? NONE}`], [tx('Processed at', '처리 시각'), d.manifest.generatedAt?.slice(0, 16).replace('T', ' ') ?? NONE],
            [tx('Layers in the package', '패키지 전체 레이어'), String(doc('manifest/dataset.json').counts?.layers ?? NONE)], [tx('Delivered without a valid pixel, not shown', '유효 픽셀이 없어 표시하지 않는 레이어'), String(d.contract.empty.length)], ...(d.contract.withheld.length ? [[tx('Delivered with an unconfirmed method, not shown', '방법이 확인되지 않아 표시하지 않는 레이어'), String(d.contract.withheld.length)]] as [string, string][] : []), [tx('Available layers in this selection', '현재 선택 조건의 레이어'), `${layers} (${tx(`${values} with values`, `값 포함 ${values}`)})`], ...[...quality].map(([k, c]): [string, string] => [`· ${qualityText(k, tx)}`, String(c)]),
          ]} /></div>
        </Panel>
        <Panel flush title={tx('Missing and restricted datasets', '없는 자료 및 제한 자료')}>
          <div className="max-h-[30rem] overflow-auto"><table className="data-table text-[13px]"><thead><tr><th>{tx('Item', '항목')}</th><th>{tx('Status', '상태')}</th><th>{tx('Reason', '사유')}</th></tr></thead>
            <tbody>{absent.map((i) => <tr key={i.item + i.status}><td>{i.item}</td><td className="whitespace-nowrap">{missing[i.status]}</td><td className="text-muted">{i.reason ?? NONE}</td></tr>)}</tbody></table></div>
        </Panel>
      </div>
      {d.contract.methods.length > 0 && <Panel flush title={tx('Method versions of the C factor', 'C 인자 방법 버전')} sub={tx('The role is the scientific priority. The quality status only says whether a file passed its checks.', '역할은 연구상 우선순위이며, 품질 상태는 파일 검증 결과입니다. 서로 별개입니다.')}><MethodTable /></Panel>}
      {methods.length > 0 && d.mode === 'private' && (
        <Panel flush title={tx('Reconstruction of the algorithms', '알고리즘 재현 상태')}>
          <div className="max-h-96 overflow-auto"><table className="data-table text-[13px]"><thead><tr><th>{tx('Topic', '항목')}</th><th>{tx('Status', '상태')}</th><th>{tx('Description', '설명')}</th></tr></thead>
            <tbody>{methods.map((x) => <tr key={x.id}><td className="whitespace-nowrap">{x.topic.replace(/_/g, ' ')}</td><td className="whitespace-nowrap">{status[x.status] ?? x.status}</td><td className="text-[12.5px] text-muted">{x.description}</td></tr>)}</tbody></table></div>
        </Panel>
      )}
      {checks.length > 0 && d.mode === 'private' && (
        <Panel flush title={tx('Scientific checks', '연구 검증 항목')}>
          <div className="max-h-96 overflow-auto"><table className="data-table text-[13px]"><thead><tr><th>{tx('Check', '항목')}</th><th>{tx('Result', '결과')}</th><th>{tx('Criterion', '기준')}</th></tr></thead>
            <tbody>{checks.map((x) => <tr key={x.check_id}><td className="num text-[12px]">{x.check_id}</td><td>{x.passed ? tx('Pass', '통과') : tx('Fail', '실패')}</td><td className="text-[12.5px] text-muted">{x.criterion}</td></tr>)}</tbody></table></div>
        </Panel>
      )}
    </>
  );
}

function Layers() {
  const tx = useTx(), d = useData(), last = d.manifest.latestValid ?? '';
  const rows = d.manifest.layers.filter((l) => l.kind !== 'vector' && l.group !== 'internal').map((l) => ({ l, n: l.temporal === 'monthly' ? Object.keys(l.asset?.files ?? {}).length : l.temporal === 'static' ? +(d.rasters.available(l.id, 'static') || !!l.asset?.images?.static) : l.entries ? Object.keys(l.entries).length : d.manifest.dates.filter((x) => d.rasters.available(l.id, x.date) || l.asset?.images?.[x.date]).length }));
  return (
    <Panel flush title={tx('Layer availability', '레이어 제공 현황')} sub={`${rows.filter((r) => r.n).length} / ${rows.length}${last ? ` · ${last}` : ''}`}>
      <div className="max-h-96 overflow-auto"><table className="data-table text-[13px]"><thead><tr><th>{tx('Layer', '레이어')}</th><th>{tx('Unit', '단위')}</th><th>{tx('Origin', '생성')}</th><th className="!text-right">{tx('Dates', '시점 수')}</th><th>{tx('Note', '비고')}</th></tr></thead>
        <tbody>{rows.map(({ l, n }) => <tr key={l.id}><td>{tx(l.title)}</td><td className="num text-[12px]">{l.unit ?? NONE}</td><td>{l.asset ? tx('File', '파일') : l.derive ? tx('Calculated in the browser', '브라우저 계산') : NONE}</td><td className="n">{n || NONE}</td><td className="text-muted">{n ? '' : (l.unavailableReason ?? tx('Data unavailable', '자료 없음'))}</td></tr>)}</tbody></table></div>
    </Panel>
  );
}

function Qa() {
  const tx = useTx(), qa = useData().qa, csv = useCsv(), [show, setShow] = useState<'issues' | 'all'>('all');
  const rows = useMemo(() => (qa?.reports ?? []).filter((r) => show === 'all' || r.status !== 'pass'), [qa, show]);
  if (!qa) return null;
  return (
    <Panel flush title={tx('Raster checks', '래스터 검증 결과')} sub={`${qa.reports.filter((r) => r.status === 'pass').length} ${tx('passed', '통과')}, ${qa.reports.filter((r) => r.status !== 'pass').length} ${tx('with remarks', '확인 필요')}`} actions={<>
      <Segmented label={tx('Show', '표시')} value={show} onChange={setShow} options={[{ value: 'all', label: tx('All', '전체') }, { value: 'issues', label: tx('Remarks', '확인 필요') }]} />
      <CsvButton onClick={() => csv('qa_report', ['role', 'key', 'file', 'status', 'crs', 'rows', 'cols', 'nodata', 'valid_pixels', 'basin_pixels', 'coverage_pct', 'min', 'max', 'unit'], qa.reports.map((r) => [r.role, r.key, r.file, r.status, r.crs, r.shape[0], r.shape[1], r.nodata, r.validPixels, r.basinPixels, r.coveragePct, r.min, r.max, r.unit]))} /></>}>
      <div className="max-h-96 overflow-auto"><table className="data-table text-[13px]"><thead><tr><th>{tx('Raster', '래스터')}</th><th>{tx('Key', '시점')}</th><th>{tx('Status', '결과')}</th><th>CRS</th><th className="!text-right">{tx('Shape', '크기')}</th><th className="!text-right">NoData</th><th className="!text-right">{tx('Valid pixels', '유효 픽셀')}</th><th className="!text-right">%</th><th className="!text-right">{tx('Min', '최소')}</th><th className="!text-right">{tx('Max', '최대')}</th><th>{tx('Unit', '단위')}</th><th>{tx('Remarks', '비고')}</th></tr></thead>
        <tbody>{rows.map((r) => <tr key={`${r.role}${r.key}`}><td>{r.role}</td><td className="num">{r.key}</td><td>{{ pass: tx('Pass', '통과'), warn: tx('Warning', '주의'), fail: tx('Fail', '실패') }[r.status]}</td><td className="num">{r.crs}</td><td className="n">{r.shape.join('×')}</td><td className="n">{r.nodata ?? NONE}</td><td className="n">{num(r.validPixels, 0)}</td><td className="n">{num(r.coveragePct, 1)}</td><td className="n">{num(r.min, 3)}</td><td className="n">{num(r.max, 3)}</td><td>{r.unit}</td><td className="text-muted">{[...r.errors, ...r.warnings].join('; ')}</td></tr>)}</tbody></table></div>
    </Panel>
  );
}
