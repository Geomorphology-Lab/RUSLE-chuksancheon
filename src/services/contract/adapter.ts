import registry from '@config/layers.json';
import project from '@config/project.json';
import qaqc from '@config/qaqc.json';
import type { AnalysisSets, Climatology, ConditionKey, Corners, EventsFile, GridSpec, GroupClass, GroupsFile, IndicesFile, Layer, LayerEntry, Manifest, MethodVersion, QualityMode, RainTotals, RFactorFile, ScenarioFile, Scene, SitesFile, StudyConfig } from '@/types/data';
import { utmToLonLat } from '@/utils/utm';
import { readLegend, unitText } from './legend';
import { baseVariable, declared, defaultMethod, isSoilLoss, isWithheld, resolveMethods, rSourceOf } from './methods';
import { windowR } from './types';
import type { AvailabilityItem, ContractLayer, ContractObservation, CoreFiles, SeriesFile, SeriesRow } from './types';

type Row = Record<string, unknown>;
type Text = { en: string; ko: string };
/** Which part of the package the pages show. */
export interface ViewOptions { series: string; quality: QualityMode; method: string | null }

export const SERIES_TITLES: Record<string, Text> = {
  s2_monthly_v1: { en: 'Monthly research series', ko: '기존 월별 연구 시계열' },
  s2_early_april_v1: { en: 'Early April observations', ko: '4월 상순 관측' },
  s2_individual_v1: { en: 'New individual scenes', ko: '신규 개별 장면' },
};
export const MAIN_SERIES = 's2_monthly_v1';

const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const str = (v: unknown) => (typeof v === 'string' && v ? v : null);
const pct = (v: unknown) => { const n = num(v); return n === null ? null : n * 100; };
const rows = <T = Row>(f: unknown): T[] => { const d = (f as { data?: unknown } | null)?.data; return Array.isArray(d) ? (d as T[]) : []; };
const fc = (x: unknown) => ((x as GeoJSON.FeatureCollection | null)?.type === 'FeatureCollection' ? (x as GeoJSON.FeatureCollection) : null);
const accepted = (x: { accepted_primary_0p70?: boolean | null; accepted_package_0p85?: boolean | null }, q: QualityMode) => q === 'all' || (x.accepted_primary_0p70 === true && (q === 'research' || x.accepted_package_0p85 === true));

/** Contract variable of a dated layer -> layer of the user interface. */
const DATED: Record<string, string> = {
  s2_true_color: 'true_color', s2_false_color: 'false_color', s2_swir: 'swir', NDVI: 'ndvi', NDMI: 'ndmi', NBR: 'nbr', valid_mask: 'valid_mask', scl: 'scl', dNDVI: 'ndvi_anomaly', dNDMI: 'ndmi_anomaly',
};
/** Contract id of a single layer -> layer of the user interface. Everything else keeps its own id. */
const SINGLE: Record<string, string> = {
  dem_20m: 'dem', tpi_100m: 'tpi', flow_accumulation: 'flow_acc', stream_distance: 'dist_stream', solar_fire_to_sampling: 'solar', forest_type_2024: 'forest_type', landcover_lv2: 'land_cover',
  cvd_primary_apr_0830: 'cumulative_deficit', rusle_k: 'k_factor', rusle_ls: 'ls_factor', rusle_p: 'p_factor',
};
const CONDITION_ID = /^(ndvi|ndmi|nbr)_(pre|post)_\d{8}$/;
const GROUP: Record<string, string> = { spatial_reference: 'terrain', terrain: 'terrain', land_cover: 'terrain', spectral: 'vegetation', baseline: 'vegetation', anomaly: 'vegetation', deficit: 'vegetation', fire: 'wildfire', rusle: 'erosion', imagery: 'imagery', quality_mask: 'imagery' };
/** Fixed classes for every soil loss map. The delivered pictures are stretched per date, so equal colours would not mean equal values. */
export const SOIL_LOSS_BREAKS = [0, 10, 25, 50, 100, 200, 500, 1000];
const DIGITS: Record<string, number> = { elevation: 0, slope: 1, aspect: 0, TPI: 1, solar: 0, flow_accumulation: 0, upslope_area: 2, stream_distance: 0, hillshade: 0, K: 4, LS: 2, R: 0, A: 1, A_fixed: 1, A_dynamic: 1, A_event: 1, delta_A: 1, A_ratio: 2, CVD: 1, CMD: 1, TWI: 2 };

function corners(g: { transform: number[]; width: number; height: number }): Corners {
  const [a, , c, , e, f] = g.transform, x1 = c + a * g.width, y1 = f + e * g.height;
  return [utmToLonLat(c, f), utmToLonLat(x1, f), utmToLonLat(x1, y1), utmToLonLat(c, y1)];
}

function statistics(s: Row | null | undefined): Record<string, number> | null {
  if (!s) return null;
  const map = { n: 'valid_pixel_count', mean: 'mean', median: 'median', sd: 'std', min: 'min', max: 'max', q1: 'p25', q3: 'p75', p95: 'p95' };
  const out = Object.fromEntries(Object.entries(map).flatMap(([k, from]) => { const v = num(s[from]); return v === null ? [] : [[k, v]]; }));
  return out.n && out.mean !== undefined ? out : null;
}

export interface Adapted {
  manifest: Manifest; boundary: GeoJSON.FeatureCollection | null; streams: GeoJSON.FeatureCollection | null;
  indices: IndicesFile | null; rFactor: RFactorFile | null; rainTotals: RainTotals | null;
  /** values_url -> the entry that describes it */
  values: Map<string, ContractLayer>;
  scenes: Scene[]; series: { id: string; title: Text; count: number }[]; methods: MethodVersion[]; view: ViewOptions;
  synthetic: boolean; issues: string[];
  /** Delivered layers that hold no valid pixel. They are counted, but not offered. */
  empty: string[];
  /** Delivered results whose method is declared as unresolved. They are counted, but not offered. */
  withheld: string[];
}

/** Pure conversion of the delivered package to the data model of the pages. Values are never changed. */
export function adaptWebDataset(files: CoreFiles, mode: Manifest['mode'], want: Partial<ViewOptions> = {}, study: StudyConfig | null = null): Adapted {
  const meta = (files['manifest/dataset.json'] ?? {}) as Row, g = meta.grid as Row, entries = ((files['manifest/layers.json'] as { layers?: ContractLayer[] } | null)?.layers ?? []);
  const { versions, of, issues } = resolveMethods(entries, study);
  const records = Object.values((files['manifest/observations.json'] ?? {}) as Row).filter(Array.isArray).flat() as ContractObservation[];
  const scenes: Scene[] = records.map((o) => ({
    id: o.observation_id, series: o.series_id, period: o.period, date: o.observation_date, imageId: o.image_id ?? null, spacecraft: o.spacecraft ?? null, coverage: pct(o.basin_valid_fraction_recomputed),
    research: accepted(o, 'research'), strict: accepted(o, 'strict'), hasData: o.index_data_available ?? o.layers.some((id) => /ndvi/.test(id)),
  })).sort((a, b) => a.date.localeCompare(b.date));
  const series = Object.entries(SERIES_TITLES).map(([id, title]) => ({ id, title, count: scenes.filter((s) => s.series === id).length }));
  const view: ViewOptions = {
    series: series.some((s) => s.id === want.series && s.count) ? want.series! : MAIN_SERIES, quality: want.quality ?? 'research',
    // Without a declared primary version nothing is preselected.
    method: versions.some((v) => v.id === want.method) ? want.method! : want.method === 'all' ? null : defaultMethod(versions),
  };

  const grid: GridSpec | null = g ? {
    transform: g.transform as GridSpec['transform'], width: Number(g.width), height: Number(g.height), crs: String(g.crs), corners: corners(g as never),
    basinPixels: num(meta.basin_cells_20m) ?? 0, basinAreaKm2: num(meta.watershed_area_km2) ?? 0,
  } : null;

  const known = new Map((registry.layers as unknown as Layer[]).filter((l) => !['c_factor', 'rusle_a', 'rusle_a_fixed', 'a_ratio', 'delta_a', 'hotspots', 'r_factor'].includes(l.id)).map((l) => [l.id, l]));
  const out = new Map<string, Layer>(), values = new Map<string, ContractLayer>(), empty: string[] = [], withheld: string[] = [];
  // Versions with a series of their own can also deliver single dates. The two are listed apart.
  const inSeries = new Set(entries.filter((l) => l.series_id && of.has(l.id)).map((l) => of.get(l.id)));
  const blank = (id: string): Layer => { const l = { ...known.get(id)! }; delete l.gate; delete l.palette; if (l.derive && !/^delta_/.test(id)) delete l.derive; l.classes = []; return l; };
  for (const id of known.keys()) out.set(id, blank(id));
  const reason = (id: string, text: string) => { const l = out.get(id); if (l) l.unavailableReason = text; };
  reason('cloud_mask', 'Not delivered. The scene classification layer (SCL) contains the cloud classes.');
  reason('burned_area', 'Not delivered. Use the burn severity classes.');

  for (const l of entries) {
    const dated = l.temporal_type === 'observation' && !!l.series_id && !!l.date, scene = !!l.series_id && l.series_id in SERIES_TITLES;
    if (scene && l.series_id !== view.series) continue;
    if (l.series_id === 'anomaly_v1' && view.series !== MAIN_SERIES) continue;
    // A file without a single valid pixel would look like a result. Masks are the exception: there an empty scene is the message.
    if (l.values_url && l.category !== 'quality_mask' && num(l.statistics?.valid_pixel_count) === 0) { empty.push(l.id); continue; }
    if (isWithheld(l)) { withheld.push(l.id); continue; }
    const version = of.get(l.id), src = rSourceOf(l.id);
    let id: string, temporal: Layer['temporal'], key: string, title: Text | undefined;
    const names = { en: l.name_en, ko: l.name_ko };
    if (l.temporal_type === 'climatology' && l.month) { id = l.variable.toLowerCase(); temporal = 'monthly'; key = String(l.month).padStart(2, '0'); title = { en: `${l.variable.split('_')[0]} baseline (same month)`, ko: `${l.variable.split('_')[0]} 기준값 (동월)` }; } else if (dated && l.variable in DATED) { id = DATED[l.variable]; temporal = 'dated'; key = l.date!; if (!known.has(id)) title = { en: 'Scene classification (SCL)', ko: '장면분류 (SCL)' }; } else if (version && (isSoilLoss(l) || l.variable === 'C') && l.date) {
      const s = { fixed844: ['fixed R', '고정 R'], dynamic844: ['dynamic R, AWS 844', '변동 R, AWS 844'], idw: ['dynamic R, interpolated', '변동 R, 보간'], event: ['events', '사상'], other: ['', ''] }[src], c = l.variable === 'C';
      id = `${c ? 'c' : 'a'}__${c ? '' : `${src}__`}${version.toLowerCase()}${l.series_id ? `__${l.series_id}` : ''}`; temporal = 'dated'; key = l.date;
      const single = !l.series_id && inSeries.has(version) ? ' (PRE, POST, AFTER)' : '';
      title = c ? { en: `C factor${single}`, ko: `C 인자${single}` } : { en: `RUSLE A, ${s[0]}${single}`, ko: `RUSLE A, ${s[1]}${single}` };
      if (out.get(id)?.entries?.[key]) { issues.push(`${l.id}: a second result of version ${version} for ${key} is listed separately`); id = l.id; temporal = 'static'; key = 'static'; title = names; }
    } else { id = SINGLE[l.id] ?? (CONDITION_ID.test(l.id) ? l.id.replace(/_\d{8}$/, '') : l.id); temporal = 'static'; key = 'static'; title = names; }

    let layer = out.get(id);
    if (!layer) out.set(id, (layer = { id, group: GROUP[l.category] ?? 'terrain', title: title ?? names, kind: 'continuous', temporal }));
    if (!layer.entries) {
      const scale = readLegend(l.legend), soil = isSoilLoss(l) || l.variable === 'A_event';
      delete layer.derive; delete layer.domain; delete layer.breaks;
      Object.assign(layer, { temporal, unit: unitText(l.unit), variable: l.variable, digits: DIGITS[baseVariable(l.variable)] ?? 3, entries: {}, asset: { dtype: 'external', files: {}, images: {}, statistics: {}, range: null }, ...scale, ...(title ? { title } : {}) });
      if (soil) Object.assign(layer, { breaks: SOIL_LOSS_BREAKS, palette: 'erosion', colors: undefined, scale: undefined });
      if (version) { layer.method = version; if (l.variable !== 'C') layer.rSource = src; const v = versions.find((x) => x.id === version)!; layer.title = { en: `${layer.title.en} · ${v.label}`, ko: `${layer.title.ko} · ${v.label}` }; }
      layer.circular = l.variable === 'aspect' || undefined;
    } else if (layer.kind === 'categorical') for (const c of readLegend(l.legend).classes ?? []) if (!layer.classes!.some((x) => x.id === c.id)) layer.classes!.push(c);

    const a = layer.asset!, basin = statistics(l.statistics_basin);
    if (l.values_url) { a.files[key] = l.values_url; values.set(l.values_url, l); }
    if (!layer.breaks) a.images![key] = { file: l.image_url, corners: l.corners as Corners };
    if (basin) a.statistics![key] = basin;
    layer.entries![key] = {
      id: l.id, date: l.date, periodStart: l.period_start, periodEnd: l.period_end, series: l.series_id ?? null, quality: l.quality_status, notes: l.quality_notes ?? null, provenance: l.provenance_id,
      r: windowR(l)?.r ?? num(l.method?.r_value), origin: l.product_origin ?? null, processed: l.method?.processing_date ?? null, gridValidPct: pct(l.valid_fraction), basinValidPixels: num(l.statistics_basin?.valid_pixel_count),
    } satisfies LayerEntry;
  }
  for (const l of out.values()) l.classes?.sort((a, b) => a.id - b.id);

  const items = Object.values(((files['manifest/availability.json'] as Row | null)?.categories ?? {}) as Record<string, AvailabilityItem[]>).flat();
  for (const i of items) if (i.reason && i.status === 'missing' && /baseline_nbr/.test(i.item)) reason('nbr_anomaly', i.reason);

  // The pages ask for `rusle_a` and `c_factor`. They answer with the selected version, or say why there is none.
  const alias = (id: string, title: Text, find: (l: Layer) => boolean) => {
    const hit = view.method ? [...out.values()].filter((l) => l.method === view.method && l.temporal === 'dated' && find(l)).sort((a, b) => Object.keys(b.entries!).length - Object.keys(a.entries!).length)[0] : undefined;
    out.set(id, hit ? { ...hit, id, group: 'internal' } : { id, title, group: 'internal', kind: 'continuous', temporal: 'dated', unavailableReason: view.method ? 'The selected method version has no such result.' : 'No method version is selected. The default version of the RUSLE results has not been confirmed.' });
  };
  alias('rusle_a', { en: 'RUSLE A', ko: 'RUSLE A' }, (l) => l.rSource === 'dynamic844');
  alias('rusle_a_fixed', { en: 'RUSLE A, fixed R', ko: 'RUSLE A, 고정 R' }, (l) => l.rSource === 'fixed844');
  alias('c_factor', { en: 'C factor', ko: 'C 인자' }, (l) => l.variable === 'C');

  // Dates of the chosen series that pass the chosen quality rule. The full list stays in `scenes`.
  const shown = scenes.filter((s) => s.series === view.series && (view.quality === 'all' || (view.quality === 'strict' ? s.strict : s.research)));
  const dates = shown.map((s) => ({ date: s.date, coveragePct: s.coverage ?? 0, valid: s.research }));
  const latest = dates.filter((d) => d.valid).at(-1)?.date ?? null;
  const declared = (meta.reference_dates ?? {}) as Row;
  const conditions = { ...Object.fromEntries((['PRE', 'POST', 'AFTER'] as const).map((k) => [k, str(declared[k]) ?? project.referenceDates[k]])), LATEST: latest } as Record<ConditionKey, string | null>;

  const table = files['timeseries/watershed.json'] as SeriesFile | null, mean = (r: SeriesRow, k: string) => num((r[k] as Row | null | undefined)?.mean);
  const observations = rows<SeriesRow>(table).filter((r) => r.series_id === view.series && accepted(r, view.quality)).map((r) => ({
    date: r.observation_date, coverage: pct(r.basin_valid_fraction) ?? 0, source: 'table' as const, ndvi: mean(r, 'NDVI'), ndmi: mean(r, 'NDMI'), nbr: mean(r, 'NBR'),
  })).sort((a, b) => a.date.localeCompare(b.date));

  const sat = ((meta.temporal_coverage as Row | undefined)?.sentinel2 ?? {}) as Row, aws = ((meta.temporal_coverage as Row | undefined)?.aws844_precipitation ?? {}) as Row;
  return {
    manifest: {
      schemaVersion: 1, mode, status: entries.length ? 'ready' : 'empty', title: String(meta.title_en ?? project.region), generatedAt: str((files['metadata/version.json'] as Row | null)?.generated_at) ?? str(meta.generated_at),
      grid, conditions, latestValid: latest, dates, groups: registry.groups as Manifest['groups'], layers: [...out.values()], resources: {}, fireDate: str((meta.fire_dates as Row | undefined)?.research_reference_date) ?? str(meta.fire_reach_date),
      coverage: { satelliteFirst: str(sat.first), satelliteLast: str(sat.last), rainFirst: str(aws.first), rainLast: str(aws.last_interval_start), rainProcessedAt: str(((files['meteorology/annual.json'] as { meta?: Row } | null)?.meta ?? {}).processed_at) },
    },
    boundary: fc(files['boundaries/watershed.geojson']), streams: fc(files['boundaries/streams.geojson']), values, scenes, series, methods: versions, view, issues,
    indices: observations.length ? { observations, climatology: climatology(entries) } : null,
    rFactor: erosivity(files, entries, conditions), rainTotals: rainTotals(files),
    synthetic: meta.synthetic === true, empty, withheld,
  };
}

/** Basin mean of each same-month baseline raster. The package has no quartiles over the years. */
function climatology(entries: ContractLayer[]): Climatology | null {
  const none = () => Array<number | null>(12).fill(null), blank = () => ({ p25: none(), median: none(), p75: none() }), out: Climatology = { ndvi: blank(), ndmi: blank(), nbr: blank() };
  let any = false;
  for (const l of entries) {
    const k = ({ NDVI_baseline: 'ndvi', NDMI_baseline: 'ndmi' } as const)[l.variable as 'NDVI_baseline'], v = num(l.statistics_basin?.mean);
    if (k && l.month && v !== null) { out[k].median[l.month - 1] = v; any = true; }
  }
  return any ? out : null;
}

function rainTotals(files: CoreFiles): RainTotals | null {
  const total = (f: unknown, key: string) => rows(f).map((r) => ({ key: String(r[key]), mm: num(r.precip_mm), completeness: pct(r.completeness) }));
  const monthly = total(files['meteorology/monthly.json'], 'month'), annual = total(files['meteorology/annual.json'], 'year');
  return monthly.length ? { daily: [], monthly, annual } : null;
}

function erosivity(files: CoreFiles, entries: ContractLayer[], conditions: Record<ConditionKey, string | null>): RFactorFile {
  const rolling = rows(files.rolling).flatMap((r) => { const v = windowR(r)?.r ?? null; return v === null ? [] : [{ date: String(r.date), r: v }]; });
  const byDate = Object.fromEntries(rolling.map((x) => [x.date, x.r]));
  const delivered = entries.filter((l) => l.variable === 'R').map((l) => {
    const s = l.statistics_basin ?? l.statistics;
    // The mean of a constant float32 raster carries rounding noise; its median is the stored value.
    return { source: rSourceOf(l.id), name: { en: l.name_en, ko: l.name_ko }, value: num(s?.median), uniform: num(s?.min) === num(s?.max), period: l.period_start ? `${l.period_start} – ${l.period_end}` : null, unit: unitText(l.unit), notes: l.quality_notes ?? null };
  });
  const fixed = delivered.find((x) => x.source === 'fixed844'), qa = ((files['meteorology/annual.json'] as { meta?: Row } | null)?.meta ?? {});
  const rule = str(((files.rolling as { meta?: Row } | null)?.meta ?? {}).rule)?.replace(/^\S+\.py:\s*/, '') ?? null;
  return {
    fixed: fixed ? { value: fixed.value === null ? null : Math.round(fixed.value * 100) / 100, unit: fixed.unit, period: fixed.period, source: fixed.name.en } : null,
    fixedCheck: num(Object.entries(qa).find(([k]) => /^fixed_R_reproduced/.test(k))?.[1]),
    byDate, rolling, delivered, windowDays: windowR(rows(files.rolling)[0] ?? {})?.days ?? null, p: 1, method: rule,
    monthly: rows(files['meteorology/monthly.json']).map((r) => ({ month: String(r.month), r: num(r.R_EI30), rolling12: null })),
    conditions: Object.fromEntries((Object.entries(conditions) as [ConditionKey, string | null][]).filter(([, d]) => d).map(([k, d]) => [k, { date: d!, value: byDate[d!] ?? null }])),
  };
}

export const readDaily = (f: unknown): RainTotals['daily'] => rows(f).map((r) => ({ key: String(r.date), mm: num(r.precip_mm), completeness: pct(r.completeness) }));

/** Times are interval starts in Korean Standard Time as delivered. They are not shifted. */
export function readEvents(f: unknown): EventsFile | null {
  const list = rows(f), m = ((f as { meta?: Row } | null)?.meta ?? {});
  if (!list.length) return null;
  return {
    method: [m.separation, m.erosive_rule, m.energy].filter(Boolean).join('; ') || null,
    events: list.map((r) => { const start = String(r.start_KST), end = String(r.end_KST); return { start, end, durationH: (Date.parse(`${end}Z`) - Date.parse(`${start}Z`)) / 36e5, totalMm: Number(r.rain_mm), i30: num(r.I30_mm_h), erosivity: num(r.EI30), erosive: r.erosive === true, complete: r.complete === true }; }),
  };
}

const TITLES: Record<string, Text> = { severity: { en: 'Burn severity', ko: '산불 피해등급' }, forest: { en: 'Forest type', ko: '임상' }, geomorphon_s30_f1: { en: 'Landform', ko: '지형 요소' }, slope_bins_deg: { en: 'Slope', ko: '경사' } };

export function readGroups(files: unknown[], view: Pick<ViewOptions, 'series' | 'quality'>): GroupsFile | null {
  const all = files.filter(Boolean) as SeriesFile[], keep = (r: SeriesRow) => r.series_id === view.series && accepted(r, view.quality);
  const dates = [...new Set(all.flatMap((f) => f.data.filter(keep).map((r) => r.observation_date)))].sort(), at = new Map(dates.map((d, i) => [d, i])), groupings: GroupsFile['groupings'] = {};
  for (const f of all) {
    const classes = new Map<string, GroupClass>();
    for (const [id, g] of Object.entries(f.meta.groups)) {
      if (!g.n_pixels) continue;
      const group = (groupings[g.grouping] ??= { title: TITLES[g.grouping] ?? { en: g.grouping, ko: g.grouping }, classes: [] }), code = /^(?:sev|frtp)(\d+)$/.exec(id)?.[1];
      const c: GroupClass = { id: code ? +code : 100 + group.classes.length, en: g.name_en, ko: g.name_ko, pixels: g.n_pixels, values: Object.fromEntries(['ndvi', 'ndmi', 'nbr', 'ndvi_anomaly', 'ndmi_anomaly'].map((k) => [k, Array<number | null>(dates.length).fill(null)])) };
      group.classes.push(c); classes.set(id, c);
    }
    for (const r of f.data) {
      const c = classes.get(r.group), i = keep(r) ? at.get(r.observation_date) : undefined;
      if (c && i !== undefined) for (const [k, v] of [['ndvi', 'NDVI'], ['ndmi', 'NDMI'], ['nbr', 'NBR'], ['ndvi_anomaly', 'dNDVI'], ['ndmi_anomaly', 'dNDMI']]) c.values[k][i] = num((r[v] as Row | null | undefined)?.mean);
    }
  }
  return dates.length ? { dates, groupings, minimumClassPixels: 0, minimumClassCoveragePct: 0 } : null;
}

/** The statistics table belongs to one method version: the one of the rasters it summarises. */
export function readScenarios(f: unknown, method: string | null): ScenarioFile | null {
  const m = ((f as { meta?: Row } | null)?.meta ?? {}), list = rows(f);
  if (!list.length) return null;
  return {
    formula: str(m.formula), units: str(m.units), domains: str(m.domains), caution: str(m.caution), scenarios: (m.scenarios ?? {}) as Record<string, string>, method,
    rows: list.map((r) => ({ scenario: String(r.scenario), domain: String(r.domain), variable: String(r.variable), group: String(r.group), n: Number(r.valid_pixel_count), mean: num(r.mean), median: num(r.median), sd: num(r.std), p95: num(r.p95), min: num(r.min), max: num(r.max), areaHa: num(r.area_ha) })),
  };
}
/** Reference tables of the study. Each set keeps its own pixel count, and nothing joins the two. */
export function readAnalysisSets(f: unknown): AnalysisSets | null {
  const x = f as Record<string, Row[] | undefined> & { meta?: Row } | null;
  if (!x || !Array.isArray(x.fixed_r_targets)) return null;
  const set = (id: 'fixed' | 'dynamic', list: Row[]) => {
    const n = [...new Set(list.map((r) => Number(r.n)))];
    return { id, pixels: n.length === 1 ? n[0] : null, rows: list.map((r) => ({ period: String(r.period), n: Number(r.n), r: num(Object.entries(r).find(([k]) => /^R_?\d+/.test(k))?.[1]), ndvi: num(r.NDVI_mean), fixed: num(r.mean_A ?? r.A_fixed_mean), fixedMedian: num(r.median_A), dynamic: num(r.A_dyn_mean) })) };
  };
  return {
    sets: [set('fixed', x.fixed_r_targets), set('dynamic', x.dynamic_september_targets ?? [])].filter((s) => s.rows.length), note: str(x.meta?.note),
    sensitivity: (x.sensitivity_six_settings ?? []).map((r) => ({ mask: String(r.mask), period: String(r.period), alpha: Number(r.alpha), cFloor: Number(r.c_floor), n: Number(r.n), mean: num(r.A_mean), median: num(r.A_median), p95: num(r.A_p95) })),
  };
}

/** Version of the archived scenario table: declared in its meta, or that of the fixed-R rasters when they all share one. */
export function scenarioMethod(f: unknown, entries: ContractLayer[], study: StudyConfig | null): string | null {
  const own = declared(((f as { meta?: Row } | null)?.meta ?? {}) as unknown as ContractLayer), { of, versions } = resolveMethods(entries, study);
  if (own.version) return versions.find((v) => v.version === own.version && (!own.role || v.role === own.role))?.id ?? own.version;
  const ids = new Set(entries.filter((l) => l.variable === 'A' && l.values_url).map((l) => of.get(l.id)));
  return ids.size === 1 ? ([...ids][0] ?? null) : null;
}

/** Site values of the restricted files. They carry no positions, and are only read from a private package. */
export function readSites(sites: unknown, series: unknown): SitesFile | null {
  const list = rows(sites), ts = rows(series);
  if (!list.length) return null;
  const attributes = { dem: 'elevation_m', slope: 'slope_deg', tpi: 'TPI100_m', solar: 'solar_irradiation', dnbr_corrected: 'dNBR_offset_corrected' }, microbial = ['ASV_richness', 'Shannon_log2', 'Faith_PD'];
  const at = (r: Row, prefix: string) => num(Object.entries(r).find(([k]) => k.startsWith(prefix))?.[1]);
  return {
    coordinatePolicy: 'hidden', microbialPublished: true,
    sites: list.map((r) => {
      const own = ts.filter((x) => x.site === r.site && x.valid === true);
      return {
        id: String(r.site), inBasin: true, attributes: Object.fromEntries(Object.entries(attributes).map(([k, c]) => [k, at(r, c)])), baseline: {},
        series: Object.fromEntries(([['ndvi', 'NDVI'], ['ndmi', 'NDMI'], ['nbr', 'NBR'], ['ndvi_anomaly', 'dNDVI'], ['ndmi_anomaly', 'dNDMI']] as const).map(([k, c]) => [k, Object.fromEntries(own.map((x) => [String(x.observation_date), num(x[c])]))])),
        microbial: Object.fromEntries(microbial.filter((k) => k in r).map((k) => [k, num(r[k])])),
      };
    }),
  };
}
export const minimumCoverage = (q: QualityMode) => (q === 'all' ? 0 : q === 'strict' ? qaqc.strictValidBasinCoveragePct : qaqc.minimumValidBasinCoveragePct);
