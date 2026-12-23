import type { StudyConfig } from '@/types/data';
import { GridCache } from '@/utils/gridCache';
import { RasterStore } from '@/utils/raster';
import { adaptWebDataset, readDaily, readAnalysisSets, readEvents, readGroups, readScenarios, readSites, scenarioMethod, type ViewOptions } from '../contract/adapter';
import { decode } from '../contract/decoder';
import { CORE_FILES, rollingPath, type ContractLayer, type CoreFiles, valueSpec } from '../contract/types';
import { get, type DataProvider, type Dataset, type LazyTables, type SourceMode } from '../provider';

/** Absolute server paths never reach the page, whatever a metadata file contains. */
export function withoutPaths(node: unknown): unknown {
  if (typeof node === 'string') return node.replace(/(?<![\w.:/])(\/(?:home|data\d*|mnt|scratch|gpfs|lustre|work|users?|opt|srv|root)\/[^\s"',;)]*|[A-Za-z]:\\[^\s"',;)]*)/gi, '[path removed]');
  if (Array.isArray(node)) return node.map(withoutPaths);
  if (node && typeof node === 'object') return Object.fromEntries(Object.entries(node).map(([k, v]) => [k, withoutPaths(v)]));
  return node;
}

const SHOWN = ['manifest/dataset.json', 'manifest/availability.json', 'metadata/version.json', 'metadata/methods.json', 'metadata/quality.json'] as const;

/** Loads a contract package (web_dataset/) from any URL and adapts it to the UI's data model. */
export async function loadWebDataset(mode: SourceMode, base: string): Promise<Dataset> {
  const read = async (p: string): Promise<unknown> => {
    const res = await fetch(base + p);
    if (res.status === 404) return null; // optional file: the feature is reported as unavailable
    if (!res.ok) throw new Error(`HTTP ${res.status} for ${p}`);
    // A static host may answer an unknown path with its HTML page.
    return /json/.test(res.headers.get('content-type') ?? '') ? res.json() : null;
  };
  const once = new Map<string, Promise<unknown>>();
  const table = (p: string) => {
    let hit = once.get(p);
    if (!hit) { hit = read(p).catch((e: unknown) => { once.delete(p); throw e; }); once.set(p, hit); }
    return hit;
  };
  const [core, study] = await Promise.all([Promise.all(CORE_FILES.map(async (p) => [p, await read(p)] as const)), (mode === 'private' ? read('study-config.json') : null) as Promise<StudyConfig | null> | null]);
  const files = Object.fromEntries(core) as CoreFiles, rolling = rollingPath(files['manifest/dataset.json']);
  const statistics = (files['manifest/dataset.json'] as { files?: { statistics?: string[] } } | null)?.files?.statistics ?? [];
  // Site values are only read from the local private package, and only when it lists them.
  const listed = (files['manifest/dataset.json'] as { files?: { sites_restricted?: string[] } } | null)?.files?.sites_restricted ?? [], restricted = (p: string) => (mode === 'private' && listed.includes(p) ? read(p) : null);
  const [moving, sites, siteSeries] = await Promise.all([rolling ? read(rolling) : null, restricted('sites/sites.json'), restricted('sites/site_timeseries.json')]);
  files.rolling = moving;
  if (!files['manifest/dataset.json'] || !files['manifest/layers.json']) throw new Error('The package has no manifest/dataset.json or manifest/layers.json');

  const entries = (files['manifest/layers.json'] as { layers?: ContractLayer[] }).layers ?? [], cache = new GridCache();
  const siteFile = readSites(sites, siteSeries), documents = Object.fromEntries(SHOWN.filter((k) => files[k]).map((k) => [k, withoutPaths(files[k])]));
  const [first, last] = (['aws844_precipitation'] as const).flatMap((k) => { const c = (files['manifest/dataset.json'] as { temporal_coverage?: Record<string, Record<string, string>> }).temporal_coverage?.[k]; return c ? [+c.first?.slice(0, 4), +c.last_interval_start?.slice(0, 4)] : []; });

  const build = (want: Partial<ViewOptions>): Dataset => {
    const a = adaptWebDataset(files, mode, want, study), grid = a.manifest.grid, key = [mode, a.view.series, a.view.quality, a.view.method ?? '-'].join('|');
    if (a.rFactor && !a.rFactor.fixed && study?.fixed_r?.value) a.rFactor.fixed = study.fixed_r;
    const rasters = new RasterStore(a.manifest, a.rFactor, async (p, signal) => (await get(base + p, signal)).arrayBuffer(), async (p, signal) => decode(await (await get(base + p, signal)).arrayBuffer(), valueSpec(a.values.get(p)!), grid!), cache, key);
    const lazy: LazyTables = {
      daily: async () => { const d = readDaily(await table('meteorology/daily.json')); return d.length ? d : null; },
      events: async () => readEvents(await table('meteorology/events.json')),
      groups: async () => readGroups(await Promise.all([table('timeseries/severity.json'), table('timeseries/forest.json'), table('timeseries/terrain.json')]), a.view),
      scenarios: async () => { const f = await table('statistics/rusle_scenarios.json'); return readScenarios(f, scenarioMethod(f, entries, study)); },
      analysis: async () => (statistics.includes('statistics/c_factor_versions.json') ? readAnalysisSets(await table('statistics/c_factor_versions.json')) : null),
      hourly: async (year) => { const f = (await table(`meteorology/hourly/aws844_${year}.json`)) as { data?: [string, number | null, number][] } | null; return f?.data ? { year, rows: f.data } : null; },
    };
    return {
      mode, key, base, synthetic: a.synthetic, minCoverage: 0, manifest: a.manifest, rasters, boundary: a.boundary, streams: a.streams, indices: a.indices, rain: null, rainTotals: a.rainTotals, rFactor: a.rFactor,
      sites: siteFile, survey: null, qa: null, provenance: null, issues: a.issues, study, documents, lazy,
      contract: { view: a.view, scenes: a.scenes, series: a.series, methods: a.methods, empty: a.empty, withheld: a.withheld, hourlyYears: first && last ? Array.from({ length: last - first + 1 }, (_, i) => last - i) : [] },
      withView: build,
    };
  };
  return build({});
}

/** Private research data, served by the dev server to localhost and by the lab server after sign-in. Never registered in the public build. */
export function privateProvider(base: string): DataProvider {
  return {
    mode: 'private',
    ready: () => fetch(`${base}manifest/dataset.json`).then((r) => r.ok && /json/.test(r.headers.get('content-type') ?? ''), () => false),
    load: () => loadWebDataset('private', base),
  };
}
