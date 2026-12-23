/** Method metadata of a C factor or soil loss layer (contract v1.1). */
export interface ContractMethod { method_version: string; model_role: string; alpha: number; beta: number; c_floor: number; c_max: number; r_method?: string | null; r_value?: number | null; processing_date?: string | null; validation_status?: string }

/** One record of layers.json, contract v1 and v1.1. */
export interface ContractLayer {
  id: string; name_ko: string; name_en: string; category: string; variable: string; unit: string | null;
  temporal_type: 'static' | 'observation' | 'period' | 'climatology'; date: string | null; period_start: string | null; period_end: string | null; series_id?: string | null; month?: number | null;
  kind?: 'continuous' | 'categorical' | 'binary' | 'rgb';
  image_url: string; values_url: string | null; corners: [number, number][]; crs: string; original_crs: string; transform: number[]; width: number; height: number; nodata: number | null;
  legend: { type: string; min?: number | null; max?: number | null; scale?: string; stops?: { value: number; color: string }[]; classes?: { value: number; label_ko: string; label_en: string; color: string }[] };
  valid_fraction: number; statistics: Record<string, unknown> | null; statistics_basin?: Record<string, unknown> | null;
  provenance_id: string; quality_status: string; quality_notes?: string | null;
  /** v1.1: which method produced the result, and whether the study or the pipeline did. Neither says anything about quality_status. */
  method?: ContractMethod | null; product_origin?: string | null;
  /** The same fields without the `method` object. */
  method_version?: string | null; model_role?: string | null; alpha?: number | null; beta?: number | null; c_floor?: number | null; c_max?: number | null;
  method_parameters?: { alpha?: number | null; beta?: number | null; c_floor?: number | null; c_max?: number | null } | null;
}
export interface ContractObservation {
  observation_id: string; series_id: string; period: string; observation_date: string; image_id: string; spacecraft?: string; layers: string[];
  basin_valid_fraction_recomputed?: number | null; accepted_primary_0p70?: boolean | null; accepted_package_0p85?: boolean | null; index_data_available?: boolean;
}
export interface GroupStat { n_group: number; n_valid: number; mean: number | null; median: number | null }
export interface SeriesRow { series_id: string; period: string; observation_date: string; group: string; name_ko?: string; name_en?: string; grouping?: string; accepted_primary_0p70?: boolean; accepted_package_0p85?: boolean; [variable: string]: unknown }
export interface SeriesFile { meta: { groups: Record<string, { name_ko: string; name_en: string; n_pixels: number; grouping: string }> }; data: SeriesRow[] }
export interface MethodItem { id: string; topic: string; status: string; description: string; code_reference?: string[] }
export interface AvailabilityItem { item: string; status: string; layer_ids?: string[]; reason?: string | null }

/** Name of the moving-window table. The window length is a study parameter, so it is read from the package and never written here. */
export const rollingPath = (dataset: unknown) => ((dataset as { files?: { meteorology?: string[] } } | null)?.files?.meteorology ?? []).find((p) => /rolling_r/.test(p)) ?? null;
export function windowR(row: object): { days: number; r: number | null } | null {
  for (const [k, v] of Object.entries(row)) { const m = /^R_(\d+)_observed$/.exec(k); if (m) return { days: +m[1], r: typeof v === 'number' && Number.isFinite(v) ? v : null }; }
  return null;
}

/** Read first; everything a page needs only sometimes is loaded when that page asks for it. */
export const CORE_FILES = [
  'manifest/dataset.json', 'manifest/layers.json', 'manifest/observations.json', 'manifest/availability.json', 'boundaries/watershed.geojson', 'boundaries/streams.geojson',
  'timeseries/watershed.json', 'meteorology/monthly.json', 'meteorology/annual.json', 'metadata/methods.json', 'metadata/quality.json', 'metadata/version.json',
] as const;
export type CoreFile = (typeof CORE_FILES)[number];
export type CoreFiles = Record<CoreFile, unknown> & { rolling?: unknown };

/** What the reader checks the file against. Small enough to post to the worker. */
export type ValueSpec = Pick<ContractLayer, 'id' | 'transform' | 'width' | 'height' | 'nodata'>;
export const valueSpec = ({ id, transform, width, height, nodata }: ContractLayer): ValueSpec => ({ id, transform, width, height, nodata });
