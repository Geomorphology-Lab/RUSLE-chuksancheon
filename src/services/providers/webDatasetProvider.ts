import type { StudyConfig } from '@/types/data';
import { RasterStore } from '@/utils/raster';
import { adaptWebDataset } from '../contract/adapter';
import { CONTRACT_PATHS, type ContractFiles } from '../contract/types';
import { readValues } from '../contract/values';
import { get, type DataProvider, type Dataset, type SourceMode } from '../provider';

/** Loads a contract package (web_dataset/) from any URL and adapts it to the UI's data model. */
export async function loadWebDataset(mode: SourceMode, base: string): Promise<Dataset> {
  const buffer = async (p: string) => (await get(base + p)).arrayBuffer();
  const read = async (p: string): Promise<unknown> => {
    const res = await fetch(base + p);
    if (res.status === 404) return null; // optional file: the feature is reported as unavailable
    if (!res.ok) throw new Error(`HTTP ${res.status} for ${p}`);
    // A static host may answer an unknown path with its HTML page.
    return /json/.test(res.headers.get('content-type') ?? '') ? res.json() : null;
  };
  const files = Object.fromEntries(await Promise.all(CONTRACT_PATHS.map(async (p) => [p, await read(p)]))) as ContractFiles;
  if (!files['manifest/dataset.json'] || !files['manifest/layers.json']) throw new Error('The package has no manifest/dataset.json or manifest/layers.json');
  const study = mode === 'private' ? ((await read('study-config.json')) as StudyConfig | null) : null;
  const a = adaptWebDataset(files, mode), grid = a.manifest.grid;
  if (a.rFactor && !a.rFactor.fixed && study?.fixed_r?.value) a.rFactor.fixed = study.fixed_r;
  const rasters = new RasterStore(a.manifest, a.rFactor, buffer, (p) => readValues(a.values.get(p)!, grid!, buffer, async (q) => (await read(q)) as Record<string, unknown> | null));
  return {
    mode, base, synthetic: a.synthetic, manifest: a.manifest, rasters, boundary: a.boundary, streams: a.streams, indices: a.indices, rain: null, rainTotals: a.rainTotals, events: a.events,
    rFactor: a.rFactor, groups: a.groups, scenarios: a.scenarios,
    // Site positions, microbial data and survey records are not part of the web contract.
    sites: null, survey: null, qa: null, provenance: null, issues: a.issues, study,
    documents: Object.fromEntries((['manifest/dataset.json', 'metadata/version.json', 'metadata/methods.json', 'metadata/quality.json', 'statistics/summary.json'] as const).filter((k) => files[k]).map((k) => [k, files[k]])),
  };
}

/** Private research data, served by the dev server to localhost only. Never registered in a build. */
export function privateProvider(base: string): DataProvider {
  return {
    mode: 'private',
    ready: () => fetch(`${base}manifest/dataset.json`).then((r) => r.ok && /json/.test(r.headers.get('content-type') ?? ''), () => false),
    load: () => loadWebDataset('private', base),
  };
}
