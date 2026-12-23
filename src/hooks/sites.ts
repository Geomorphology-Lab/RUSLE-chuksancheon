import { project } from '@/config';
import { useData } from './data';
import { MAX_SITES, useApp } from './store';

/** The sites being compared. A stored selection belongs to one data source; without a valid one, the first three are used. */
export function useSites() {
  const all = useData().sites?.sites, { sites, set } = useApp();
  const ids = all ? all.map((s) => s.id) : project.sites, own = sites.filter((x) => ids.includes(x)), picked = own.length ? own : ids.slice(0, 3);
  const toggle = (id: string) => set({ sites: !picked.includes(id) ? [...picked, id].slice(0, MAX_SITES) : picked.length > 1 ? picked.filter((x) => x !== id) : picked });
  return { ids, picked, toggle };
}
