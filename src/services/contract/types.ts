/** The delivered web_dataset package (data_contract_v1). Field names follow the package, not the UI. */
export interface ContractLayer {
  id: string; name_ko: string; name_en: string; category: string; variable: string; unit?: string | null;
  temporal_type: string; date?: string | null; period_start?: string | null; period_end?: string | null;
  image_url?: string | null; values_url?: string | null; bounds?: unknown; corners?: [number, number][] | null;
  crs?: string | null; original_crs?: string | null; transform?: number[] | null; width?: number | null; height?: number | null; nodata?: number | string | null;
  legend?: unknown; valid_fraction?: number | null; statistics?: Record<string, unknown> | null; provenance_id?: string | null; quality_status?: string | null;
  dtype?: string; scale?: number; offset?: number;
}

/** Path inside the package -> parsed JSON, or null when the package does not contain it. */
export type ContractFiles = Record<ContractPath, unknown>;
export const CONTRACT_PATHS = [
  'manifest/dataset.json', 'manifest/layers.json', 'manifest/observations.json', 'manifest/availability.json', 'boundaries/watershed.geojson', 'boundaries/streams.geojson',
  'timeseries/watershed.json', 'timeseries/severity.json', 'timeseries/forest.json', 'timeseries/terrain.json', 'meteorology/daily.json', 'meteorology/monthly.json',
  'meteorology/events.json', 'statistics/summary.json', 'statistics/rusle_scenarios.json', 'metadata/methods.json', 'metadata/quality.json', 'metadata/version.json',
] as const;
export type ContractPath = (typeof CONTRACT_PATHS)[number];
