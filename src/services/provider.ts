import type { AnalysisSets, EventsFile, GroupsFile, HourlyRain, IndicesFile, Manifest, MethodVersion, Provenance, QaFile, RainFile, RainTotal, RainTotals, RFactorFile, ScenarioFile, Scene, SitesFile, StudyConfig, SurveyFile, Text } from '@/types/data';
import type { RasterStore } from '@/utils/raster';
import type { ViewOptions } from './contract/adapter';

export type SourceMode = 'demo' | 'production' | 'private';
export type { ViewOptions } from './contract/adapter';

/** Larger tables, fetched when a page first asks for them and then kept. */
export interface LazyTables {
  daily(): Promise<RainTotal[] | null>;
  events(): Promise<EventsFile | null>;
  groups(): Promise<GroupsFile | null>;
  scenarios(): Promise<ScenarioFile | null>;
  analysis(): Promise<AnalysisSets | null>;
  hourly(year: number): Promise<HourlyRain | null>;
}

/** Only packages that follow the HPC data contract have these. */
export interface ContractInfo {
  view: ViewOptions;
  /** Every scene of the package, including the rejected ones. */
  scenes: Scene[];
  series: { id: string; title: Text; count: number }[];
  methods: MethodVersion[]; empty: string[];
  /** Results whose method the package could not confirm. */
  withheld: string[];
  /** Years with an hourly file. */
  hourlyYears: number[];
}

/** What every page works with. Pages never know which provider produced it. */
export interface Dataset {
  mode: SourceMode;
  /** Identifies the source and the chosen view; part of every cache key. */
  key: string;
  /** URL prefix of the files named in the manifest. */
  base: string;
  /** True for made-up values, whatever the source. Drives the DEMO DATA banner and file names. */
  synthetic: boolean;
  /** Observations below this valid basin share are left out of charts. Contract packages are filtered when they are read. */
  minCoverage: number;
  manifest: Manifest; rasters: RasterStore;
  boundary: GeoJSON.FeatureCollection | null; streams: GeoJSON.FeatureCollection | null;
  indices: IndicesFile | null; rain: RainFile | null; rainTotals: RainTotals | null; rFactor: RFactorFile | null;
  sites: SitesFile | null; survey: SurveyFile | null; qa: QaFile | null; provenance: Provenance | null;
  lazy: LazyTables;
  contract: ContractInfo | null;
  /** Parameters behind the results: synthetic in the demo, private in local use, absent in a public build. */
  study: StudyConfig | null;
  /** Metadata documents of a contract package. */
  documents: Record<string, unknown>;
  issues: string[];
  /** The same data with another series, quality rule or method version. */
  withView(view: Partial<ViewOptions>): Dataset;
}

/** One source of data. To connect another source, write a provider; nothing else changes. */
export interface DataProvider {
  mode: SourceMode;
  /** Whether there is anything to load. Must not throw. */
  ready(): Promise<boolean>;
  load(): Promise<Dataset>;
}

export async function get(url: string, signal?: AbortSignal): Promise<Response> {
  const res = await fetch(url, { signal });
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  return res;
}
