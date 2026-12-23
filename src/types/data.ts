/** The data contract between pipeline/export and the UI. Change both sides together. */
export type Text = { en: string; ko: string };
export type ConditionKey = 'PRE' | 'POST' | 'AFTER' | 'LATEST';
export type IndexKey = 'ndvi' | 'ndmi' | 'nbr';

export interface LayerClass { id: number; en: string; ko: string; color?: string; key?: string; min?: number | null; max?: number | null }

export interface LayerAsset {
  /** 'external' grids are read by the provider's own reader (contract packages). */
  dtype: 'int16' | 'uint8' | 'float32' | 'image' | 'external';
  scale?: number;
  nodata?: number | null;
  range?: [number, number] | null;
  /** key is an ISO date, a two-digit month (baselines) or "static" */
  files: Record<string, string>;
  geotiff?: Record<string, string>;
  /** Ready-made display images. Corners are WGS84: top-left, top-right, bottom-right, bottom-left. */
  images?: Record<string, { file: string; corners: Corners }>;
  /** Statistics delivered with the package, used when no numeric values were delivered. */
  statistics?: Record<string, Record<string, unknown>>;
}
export type Corners = [[number, number], [number, number], [number, number], [number, number]];

export type Derive =
  | { op: 'copy'; a: string }
  | { op: 'diff' | 'ratio'; a: string; b: string }
  | { op: 'hotspot'; a: string; ref: string }
  | { op: 'rusle'; r: 'date' | 'fixed' }
  | { op: 'constant'; value: 'p' }
  | { op: 'r' };

export interface Layer {
  id: string;
  group: string;
  title: Text;
  kind: 'continuous' | 'categorical' | 'rgb' | 'vector';
  temporal: 'static' | 'dated' | 'monthly';
  unit?: string;
  palette?: string;
  /** Colour stops supplied by the data package; they take precedence over `palette`. */
  colors?: string[];
  domain?: [number, number];
  breaks?: number[];
  digits?: number;
  scale?: 'log';
  circular?: boolean;
  classes?: LayerClass[];
  vector?: 'streams' | 'sites' | 'photos' | 'survey';
  derive?: Derive;
  note?: Text;
  gate?: string;
  asset?: LayerAsset;
  unavailableReason?: string;
}

export interface GridSpec {
  crs: string;
  transform: [number, number, number, number, number, number];
  width: number;
  height: number;
  corners: Corners;
  basinPixels: number;
  basinAreaKm2: number;
}

export interface Manifest {
  schemaVersion: 1;
  mode: 'demo' | 'production' | 'private';
  status: 'ready' | 'empty';
  title: string;
  generatedAt: string | null;
  grid: GridSpec | null;
  conditions: Partial<Record<ConditionKey, string | null>>;
  latestValid: string | null;
  dates: { date: string; coveragePct: number; valid: boolean }[];
  groups: { id: string; title: Text }[];
  layers: Layer[];
  resources: Partial<Record<'boundary' | 'streams' | 'indices' | 'rain' | 'events' | 'rFactor' | 'groups' | 'sites' | 'survey' | 'qa' | 'provenance', string | null>>;
}

export interface Observation {
  date: string; coverage: number; source: 'raster' | 'table';
  ndvi: number | null; ndmi: number | null; nbr: number | null;
  c?: number | null; a?: number | null; aFixed?: number | null;
}
export type Climatology = Record<IndexKey, { p25: (number | null)[]; median: (number | null)[]; p75: (number | null)[] }>;
export interface IndicesFile { observations: Observation[]; climatology: Climatology | null }

export interface RainFile { station: { network: string; id: string }; timezone: string; start: string; hours: number; wet: [number, number][]; missing: [number, number][] }
export interface RainEvent { start: string; end: string; durationH: number | null; totalMm: number; maxHourlyMm?: number | null; i30?: number | null; erosivity: number | null }
export interface RainTotal { key: string; mm: number | null; completeness: number | null }
export interface RainTotals { daily: RainTotal[]; monthly: RainTotal[] }
export interface EventsFile { method: string | null; events: RainEvent[] }

export interface RFactorFile {
  fixed: { value: number | null; unit?: string; period?: string | null; source?: string | null } | null;
  byDate: Record<string, number>;
  monthly: { month: string; r: number | null; rolling12: number | null }[];
  conditions: Partial<Record<ConditionKey, { date: string; value: number | null | undefined; period?: string | null }>>;
  method: string | null;
  p: number;
}

/** Statistics of one R x C scenario delivered with the data package. */
export interface Scenario {
  r: string; c: string; rMode: string | null; rValue: number | null; mean: number | null; median: number | null; sd: number | null; min: number | null; max: number | null;
  p90: number | null; p95: number | null; n: number | null; areaHa: number | null; total: number | null;
}

export interface GroupClass { id: number; en: string; ko: string; color?: string | null; pixels: number; values: Record<string, (number | null)[]> }
export interface GroupsFile { dates: string[]; groupings: Record<string, { title: Text; classes: GroupClass[] }>; minimumClassPixels: number; minimumClassCoveragePct: number }

export interface Site {
  id: string; inBasin: boolean;
  easting?: number; northing?: number; lon?: number; lat?: number;
  approximate?: { x: number; y: number; cellMetres: number };
  attributes: Record<string, number | null>;
  series: Record<string, Record<string, number | null>>;
  baseline: Record<string, Record<string, number | null>>;
  microbial?: Record<string, number | string | null>;
}
export interface SitesFile { coordinatePolicy: 'exact' | 'generalized' | 'hidden'; microbialPublished: boolean; sites: Site[] }

export interface SurveyRecord {
  id: string; date: string; siteId: string; surveyor?: string; soilMoisturePct?: number | null; litterDepthCm?: number | null;
  groundCoverPct?: number | null; note?: string; photos: string[];
}
export interface SurveyFile { records: SurveyRecord[] }

export interface QaReport {
  role: string; key: string; file: string; status: 'pass' | 'warn' | 'fail'; crs: string; extent: number[]; shape: number[]; nodata: number | null;
  validPixels: number; basinPixels: number; coveragePct: number; min: number | null; max: number | null; unit: string | null; nirBand: string | null;
  errors: string[]; warnings: string[];
}
export interface QaFile { reports: QaReport[]; notes: string[] }
export type MethodEntry = { verified?: boolean; evidence?: string | null; parameters?: Record<string, number | string | null> | null } & Record<string, unknown>;
export interface Provenance { mode: string; notes: string[]; methods: Record<string, MethodEntry>; dnbrOffset?: number | null; baselineMinimumYears?: number | null; inputs: string[] }
/** Same sections as config/study.example.json. */
export interface StudyConfig {
  methods?: Record<string, MethodEntry>;
  qaqc?: { dnbr?: { reportedOffset?: number | null }; baseline?: { minimumYears?: number | null } };
  fixed_r?: { value: number | null; unit?: string; period?: string | null; source?: string | null };
}
