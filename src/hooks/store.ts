import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';
import type { SourceMode } from '@/services/data';
import type { QualityMode } from '@/types/data';
import type { LegendFilter } from '@/utils/palette';

export type Lang = 'en' | 'ko';

/** View state shared by every page. */
export interface AppState {
  lang: Lang;
  source: SourceMode | null;
  /** null means the latest valid observation */
  date: string | null;
  layer: string;
  /** Satellite series shown. Different series are never merged. */
  series: string;
  quality: QualityMode;
  /** C factor version of the RUSLE results: null is the declared primary version, 'all' is no filter. */
  method: string | null;
  opacity: number;
  overlays: { boundary: boolean; streams: boolean; sites: boolean; photos: boolean; survey: boolean; basemap: boolean };
  sites: string[];
  pixel: [number, number] | null;
  polygon: [number, number][];
  drawing: boolean;
  filters: Record<string, LegendFilter>;
  set: (patch: Partial<Omit<AppState, 'set'>>) => void;
  toggleOverlay: (k: keyof AppState['overlays']) => void;
  toggleSite: (id: string) => void;
  setFilter: (layer: string, f: LegendFilter | undefined) => void;
}

export const MAX_SITES = 8;

export const useApp = create<AppState>()(
  persist(
    (set) => ({
      lang: 'en', source: null, date: null, layer: 'ndvi', series: 's2_monthly_v1', quality: 'research', method: null, opacity: 0.9,
      overlays: { boundary: true, streams: true, sites: true, photos: false, survey: false, basemap: false },
      sites: ['WF1', 'WF2', 'WF3'], pixel: null, polygon: [], drawing: false, filters: {},
      set: (patch) => set(patch),
      toggleOverlay: (k) => set((s) => ({ overlays: { ...s.overlays, [k]: !s.overlays[k] } })),
      toggleSite: (id) => set((s) => ({ sites: s.sites.includes(id) ? s.sites.filter((x) => x !== id) : s.sites.length < MAX_SITES ? [...s.sites, id] : s.sites })),
      setFilter: (layer, f) => set((s) => {
        const filters = { ...s.filters };
        if (f) filters[layer] = f; else delete filters[layer];
        return { filters };
      }),
    }),
    {
      name: 'chuksancheon-view', version: 2, storage: createJSONStorage(() => sessionStorage),
      partialize: ({ lang, source, date, layer, series, quality, method, opacity, overlays, sites }) => ({ lang, source, date, layer, series, quality, method, opacity, overlays, sites }),
    },
  ),
);
