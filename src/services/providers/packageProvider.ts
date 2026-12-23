import type { Manifest, EventsFile, GroupsFile, IndicesFile, Provenance, QaFile, RainFile, RFactorFile, SitesFile, SurveyFile } from '@/types/data';
import { RasterStore } from '@/utils/raster';
import { get, type DataProvider, type Dataset, type SourceMode } from '../provider';
import { loadWebDataset } from './webDatasetProvider';

type Head = Manifest | { schemaVersion: 1; mode: SourceMode; status: 'contract'; path: string };

/** Data shipped with the site under data/<mode>/: the synthetic demo, or approved production data. */
export function packageProvider(mode: 'demo' | 'production', root: string): DataProvider {
  let head: Promise<Head> | undefined;
  const manifest = () => (head ??= get(`${root}manifest.json`).then(async (r) => {
    const m = (await r.json()) as Head;
    if (m.schemaVersion !== 1) throw new Error(`Unsupported manifest version ${String(m.schemaVersion)}`);
    if (m.mode !== mode) throw new Error(`${mode} folder contains ${m.mode} data`);
    return m;
  }).catch((e: unknown) => { head = undefined; throw e; }));

  return {
    mode,
    ready: () => manifest().then((m) => m.status !== 'empty', () => false),
    async load(): Promise<Dataset> {
      const m = await manifest();
      if (m.status === 'contract') return loadWebDataset(mode, root + m.path);
      const json = async <T>(key: keyof Manifest['resources']): Promise<T | null> => {
        const path = m.resources[key];
        return path ? ((await (await get(root + path)).json()) as T) : null;
      };
      const [boundary, streams, indices, rain, events, rFactor, groups, sites, survey, qa, provenance] = await Promise.all([
        json<GeoJSON.FeatureCollection>('boundary'), json<GeoJSON.FeatureCollection>('streams'), json<IndicesFile>('indices'), json<RainFile>('rain'),
        json<EventsFile>('events'), json<RFactorFile>('rFactor'), json<GroupsFile>('groups'), json<SitesFile>('sites'),
        json<SurveyFile>('survey'), json<QaFile>('qa'), json<Provenance>('provenance'),
      ]);
      const rasters = new RasterStore(m, rFactor, async (p) => (await get(root + p)).arrayBuffer());
      return { mode, base: root, synthetic: mode === 'demo', manifest: m, rasters, boundary, streams, indices, rain, rainTotals: null, events, rFactor, groups, scenarios: null, sites, survey, qa, provenance, documents: {},
        study: provenance ? { methods: provenance.methods, qaqc: { dnbr: { reportedOffset: provenance.dnbrOffset }, baseline: { minimumYears: provenance.baselineMinimumYears } } } : null, issues: [] };
    },
  };
}
