import { lazy, Suspense } from 'react';
import { Loading } from '@/components/ui';
import type { MapViewProps } from './MapView';

const MapView = lazy(() => import('./MapView'));

/** The map library is large, so it is only downloaded by pages that show a map. */
export function LazyMap(p: MapViewProps) {
  return <Suspense fallback={<div className={p.className}><Loading /></div>}><MapView {...p} /></Suspense>;
}
