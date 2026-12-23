/**
 * Every assumption about names in the delivered package is in this file.
 * When data_contract_v1 uses other names, change the lists here and nothing else.
 */
export type Row = Record<string, unknown>;

export const norm = (s: unknown) => String(s ?? '').trim().toLowerCase().replace(/[^a-z0-9가-힣]+/g, '_').replace(/^_|_$/g, '');

/** Contract `variable` -> layer id of config/layers.json. "Delta NDVI" is read as NDVI minus its monthly baseline. */
const VARIABLES: Record<string, string[]> = {
  ndvi: ['ndvi'], ndmi: ['ndmi'], nbr: ['nbr'],
  ndvi_baseline: ['ndvi_baseline', 'ndvi_background', 'ndvi_climatology', 'background_ndvi'], ndmi_baseline: ['ndmi_baseline', 'ndmi_background'], nbr_baseline: ['nbr_baseline', 'nbr_background'],
  ndvi_anomaly: ['ndvi_anomaly', 'delta_ndvi', 'deltandvi', 'dndvi'], ndmi_anomaly: ['ndmi_anomaly', 'delta_ndmi'], nbr_anomaly: ['nbr_anomaly', 'delta_nbr'],
  cumulative_deficit: ['cumulative_deficit', 'cumulative_ndvi_deficit'],
  dnbr_raw: ['dnbr_raw', 'raw_dnbr'], dnbr_corrected: ['dnbr_corrected', 'dnbrc', 'corrected_dnbr', 'dnbr'], burn_severity: ['burn_severity', 'severity', 'fire_severity'], burned_area: ['burned_area'],
  r_factor: ['r', 'r_factor'], k_factor: ['k', 'k_factor'], ls_factor: ['ls', 'ls_factor'], c_factor: ['c', 'c_factor'], p_factor: ['p', 'p_factor'],
  rusle_a: ['a', 'rusle_a', 'soil_loss', 'a_dynamic', 'rusle_a_dynamic', 'a_variable_r'], rusle_a_fixed: ['a_fixed', 'rusle_a_fixed', 'soil_loss_fixed_r', 'a_fixed_r'],
  a_ratio: ['a_ratio'], hotspots: ['hotspot', 'hotspots'],
  dem: ['dem', 'elevation'], hillshade: ['hillshade'], slope: ['slope', 'slope_deg'], aspect: ['aspect', 'aspect_deg'], tpi: ['tpi'], solar: ['solar', 'solar_radiation'],
  flow_acc: ['flow_acc', 'flow_accumulation'], dist_stream: ['dist_stream', 'distance_to_stream', 'stream_distance'],
  forest_type: ['forest_type', 'forest'], land_cover: ['land_cover', 'landcover'], soil_map: ['soil_map', 'soil'],
  true_color: ['true_color', 'rgb'], false_color: ['false_color', 'nir_false_color'], swir: ['swir'], cloud_mask: ['cloud_mask'], valid_mask: ['valid_mask', 'valid_pixel_mask'],
};
const BY_NAME = new Map(Object.entries(VARIABLES).flatMap(([id, names]) => names.map((n) => [n, id] as const)));

export function layerIdFor(variable: string, entryId: string): string {
  const v = norm(variable).replace(/_\d+m$/, ''), id = BY_NAME.get(v) ?? v;
  return id === 'rusle_a' && /fixed/.test(norm(entryId)) ? 'rusle_a_fixed' : id;
}

/** Wide table columns. */
export const COLUMNS = {
  date: ['date', 'observation_date', 'image_date', 'acquisition_date', 'scene_date'],
  coverage: ['valid_fraction', 'coverage', 'coverage_pct', 'valid_pct', 'valid_coverage'],
  valid: ['valid', 'is_valid', 'usable', 'accepted'],
  ndvi: ['ndvi', 'ndvi_mean', 'mean_ndvi'], ndmi: ['ndmi', 'ndmi_mean', 'mean_ndmi'], nbr: ['nbr', 'nbr_mean', 'mean_nbr'],
  ndvi_anomaly: ['ndvi_anomaly', 'delta_ndvi', 'delta_ndvi_mean', 'ndvi_anomaly_mean'], ndmi_anomaly: ['ndmi_anomaly', 'delta_ndmi_mean'], nbr_anomaly: ['nbr_anomaly', 'delta_nbr_mean'],
  c: ['c', 'c_factor', 'c_mean', 'c_factor_mean'], a: ['a', 'a_mean', 'rusle_a', 'a_dynamic_mean', 'rusle_a_mean', 'soil_loss_mean'], aFixed: ['a_fixed', 'a_fixed_mean', 'rusle_a_fixed', 'rusle_a_fixed_mean'],
  r: ['r', 'r_factor', 'r_value'], rolling12: ['r_12m', 'rolling12', 'r_rolling12', 'rolling_12m_r', 'r_rolling_12m'],
  month: ['month', 'year_month', 'period', 'date'], mm: ['rain_mm', 'precipitation_mm', 'rainfall_mm', 'mm', 'rain', 'total_mm'], completeness: ['completeness', 'completeness_pct', 'valid_fraction', 'coverage'],
  start: ['start', 'start_time', 'start_kst', 'event_start'], end: ['end', 'end_time', 'end_kst', 'event_end'], duration: ['duration_h', 'duration_hours'],
  eventMm: ['total_mm', 'rain_mm', 'rainfall_mm', 'mm'], i30: ['i30', 'i30_mm_h'], ei30: ['ei30', 'erosivity', 'r'],
  classId: ['class_id', 'class_code', 'code', 'class', 'group_id', 'group', 'id'], classEn: ['name_en', 'class_name_en', 'label_en', 'class_name', 'label', 'name', 'class', 'group'],
  classKo: ['name_ko', 'class_name_ko', 'label_ko', 'class_name', 'label', 'name', 'class', 'group'], color: ['color', 'colour'], n: ['n', 'n_pixels', 'pixels', 'pixel_count', 'valid_pixels', 'count'],
  grouping: ['grouping', 'group_type', 'terrain_variable', 'factor'],
  rCond: ['r_condition', 'r_scenario', 'r_period', 'r_date', 'r_label'], cCond: ['c_condition', 'c_scenario', 'c_period', 'c_date', 'c_label'], rMode: ['r_mode', 'r_type'],
  mean: ['mean', 'a_mean'], median: ['median', 'a_median'], sd: ['sd', 'std', 'a_sd'], min: ['min', 'a_min'], max: ['max', 'a_max'], p90: ['p90', 'a_p90'], p95: ['p95', 'a_p95'],
  areaHa: ['valid_area_ha', 'area_ha'], total: ['total_soil_loss', 'total_t_yr', 'total', 'total_t'],
  variable: ['variable', 'index', 'indicator'],
} as const;
export type Column = keyof typeof COLUMNS;

/** 'EI30_observed' -> 'ei30' and 'R_120_observed' -> 'r': suffixes for the source and the window length are not part of the name. */
const column = (k: string) => norm(k).replace(/_observed$/, '').replace(/^r_\d{2,3}$/, 'r');

export function pick(row: Row, col: Column): unknown {
  const map = new Map(Object.entries(row).map(([k, v]) => [column(k), v]));
  for (const name of COLUMNS[col]) { const v = map.get(name); if (v !== undefined && v !== null && v !== '' && typeof v !== 'object') return v; }
  return undefined;
}
export function numOf(row: Row, col: Column): number | null {
  const v = pick(row, col), n = typeof v === 'number' ? v : typeof v === 'string' ? Number(v) : NaN;
  return Number.isFinite(n) ? n : null;
}
export const textOf = (row: Row, col: Column): string | undefined => { const v = pick(row, col); return v === undefined ? undefined : String(v); };

/** Percent, whether the package stores 0-1 or 0-100. */
export const percent = (v: number | null) => (v === null ? null : v <= 1.000001 ? v * 100 : v);

/** Records from an array, from {records|data|...: []}, from a single array property, or from column arrays. */
export function rowsOf(data: unknown): Row[] {
  if (Array.isArray(data)) return data.filter((x): x is Row => !!x && typeof x === 'object');
  if (!data || typeof data !== 'object') return [];
  const o = data as Row;
  for (const k of ['records', 'data', 'rows', 'items', 'observations', 'layers', 'events', 'series', 'scenarios', 'values', 'daily', 'monthly', 'classes']) if (Array.isArray(o[k]) && (o[k] as unknown[]).every((x) => x && typeof x === 'object' && !Array.isArray(x))) return o[k] as Row[];
  const arrays = Object.entries(o).filter(([, v]) => Array.isArray(v)) as [string, unknown[]][];
  if (arrays.length > 1 && arrays.every(([, v]) => v.length === arrays[0][1].length && v.every((x) => x === null || typeof x !== 'object')))
    return arrays[0][1].map((_, i) => Object.fromEntries(arrays.map(([k, v]) => [k, v[i]])));
  return [];
}

export function findKey(node: unknown, names: string[], depth = 0): unknown {
  if (!node || typeof node !== 'object' || depth > 5) return undefined;
  for (const [k, v] of Object.entries(node)) if (names.includes(norm(k)) && v !== null) return v;
  for (const v of Object.values(node)) { const hit = findKey(v, names, depth + 1); if (hit !== undefined) return hit; }
  return undefined;
}
