import { packageProvider } from './providers/packageProvider';
import { privateProvider } from './providers/webDatasetProvider';
import type { DataProvider, Dataset, SourceMode } from './provider';

export type { Dataset, SourceMode, ViewOptions } from './provider';

/** Fixed at build time: demo, production or auto. */
export const BUILD_MODE = (import.meta.env.VITE_DATA_MODE ?? 'auto') as SourceMode | 'auto';
/** Set in vite.config.ts: 'computer' on the dev server, 'lab' in the internal build, empty in the public build. */
declare const __PRIVATE_SOURCE__: 'computer' | 'lab' | '';
export const LAB = __PRIVATE_SOURCE__ === 'lab';
const base = import.meta.env.BASE_URL;

/** In order of preference. Mock data and real data never share a provider. */
const providers: DataProvider[] = [
  ...(__PRIVATE_SOURCE__ ? [privateProvider(`${base}private-data/`)] : []),
  packageProvider('production', `${base}data/production/`),
  packageProvider('demo', `${base}data/demo/`),
].filter((p) => BUILD_MODE === 'auto' || p.mode === BUILD_MODE);

export async function loadDataset(pref: SourceMode | null): Promise<Dataset & { sources: SourceMode[] }> {
  const ready = await Promise.all(providers.map((p) => p.ready()));
  // The private source is only offered when a package is installed; production is offered even while empty.
  const offered = providers.filter((p, i) => p.mode !== 'private' || ready[i]);
  const chosen = offered.find((p) => p.mode === pref) ?? providers.find((_, i) => ready[i]) ?? offered[0];
  return { ...(await chosen.load()), sources: offered.map((p) => p.mode) };
}
