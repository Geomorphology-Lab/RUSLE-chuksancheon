import { packageProvider } from './providers/packageProvider';
import { privateProvider } from './providers/webDatasetProvider';
import type { DataProvider, Dataset, SourceMode } from './provider';

export type { Dataset, SourceMode, ViewOptions } from './provider';

/** Fixed at build time: demo, production or auto. */
export const BUILD_MODE = (import.meta.env.VITE_DATA_MODE ?? 'auto') as SourceMode | 'auto';
/** Set in vite.config.ts from the command, because import.meta.env.DEV is also true in a build with NODE_ENV=test. */
declare const __DEV_SERVER__: boolean;
const base = import.meta.env.BASE_URL;

/** In order of preference. Mock data and real data never share a provider. */
const providers: DataProvider[] = [
  ...(__DEV_SERVER__ ? [privateProvider(`${base}private-data/`)] : []),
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
