import type { EventsFile, GroupsFile, IndicesFile, Manifest, Provenance, QaFile, RainFile, RainTotals, RFactorFile, Scenario, SitesFile, StudyConfig, SurveyFile } from '@/types/data';
import type { RasterStore } from '@/utils/raster';

export type SourceMode = 'demo' | 'production' | 'private';

/** What every page works with. Pages never know which provider produced it. */
export interface Dataset {
  mode: SourceMode;
  /** URL prefix of the files named in the manifest. */
  base: string;
  /** True for made-up values, whatever the source. Drives the DEMO DATA banner and file names. */
  synthetic: boolean;
  manifest: Manifest; rasters: RasterStore;
  boundary: GeoJSON.FeatureCollection | null; streams: GeoJSON.FeatureCollection | null;
  indices: IndicesFile | null; rain: RainFile | null; rainTotals: RainTotals | null; events: EventsFile | null; rFactor: RFactorFile | null;
  groups: GroupsFile | null; scenarios: Scenario[] | null; sites: SitesFile | null; survey: SurveyFile | null; qa: QaFile | null; provenance: Provenance | null;
  /** Parameters behind the results: synthetic in the demo, private in local use, absent in a public build. */
  study: StudyConfig | null;
  /** Metadata documents of a contract package, shown as delivered. */
  documents: Record<string, unknown>;
  issues: string[];
}

/** One source of data. To connect another source, write a provider; nothing else changes. */
export interface DataProvider {
  mode: SourceMode;
  /** Whether there is anything to load. Must not throw. */
  ready(): Promise<boolean>;
  load(): Promise<Dataset>;
}

export async function get(url: string): Promise<Response> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  return res;
}
