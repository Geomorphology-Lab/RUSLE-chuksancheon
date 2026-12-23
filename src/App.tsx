import { Component, lazy, Suspense, useMemo, type ReactNode } from 'react';
import { HashRouter, Navigate, Route, Routes } from 'react-router-dom';
import { Loading } from '@/components/ui';
import { DataContext, useAsync } from '@/hooks/data';
import { useApp } from '@/hooks/store';
import { useTx } from '@/i18n';
import { AppLayout } from '@/layouts/AppLayout';
import { loadDataset } from '@/services/data';

const Overview = lazy(() => import('@/pages/Overview'));
const MapExplorer = lazy(() => import('@/pages/MapExplorer'));
const Vegetation = lazy(() => import('@/pages/Vegetation'));
const Erosion = lazy(() => import('@/pages/Erosion'));
const Meteorology = lazy(() => import('@/pages/Meteorology'));
const Sites = lazy(() => import('@/pages/Sites'));
const Terrain = lazy(() => import('@/pages/Terrain'));
const Survey = lazy(() => import('@/pages/Survey'));
const Methods = lazy(() => import('@/pages/Methods'));

function Problem({ detail }: { detail?: string }) {
  const tx = useTx();
  return (
    <div role="alert" className="m-6 max-w-xl border border-line bg-panel p-4">
      <h1 className="font-semibold">{tx('The page could not be shown', '페이지를 표시할 수 없습니다')}</h1>
      <p className="my-2 text-muted">{detail}</p>
      <button type="button" className="btn" onClick={() => location.reload()}>{tx('Reload', '새로고침')}</button>
    </div>
  );
}

class Boundary extends Component<{ children: ReactNode }, { error?: Error }> {
  state: { error?: Error } = {};
  static getDerivedStateFromError(error: Error) { return { error }; }
  render() { return this.state.error ? <Problem detail={this.state.error.message} /> : this.props.children; }
}

export function App() {
  const source = useApp((s) => s.source);
  const { series, quality, method } = useApp();
  const { data: loaded, error } = useAsync(`dataset|${source}`, () => loadDataset(source));
  const data = useMemo(() => loaded && { ...loaded.withView({ series, quality, method }), sources: loaded.sources }, [loaded, series, quality, method]);
  if (error) return <Problem detail={error} />;
  if (!data) return <Loading className="min-h-dvh" />;
  const page = (el: ReactNode) => <Boundary><Suspense fallback={<Loading className="min-h-96" />}>{el}</Suspense></Boundary>;
  return (
    <DataContext value={data}>
      <HashRouter>
        <Routes>
          <Route element={<AppLayout />}>
            <Route index element={page(<Overview />)} />
            <Route path="map" element={page(<MapExplorer />)} />
            <Route path="vegetation" element={page(<Vegetation />)} />
            <Route path="erosion" element={page(<Erosion />)} />
            <Route path="meteorology" element={page(<Meteorology />)} />
            <Route path="sites" element={page(<Sites />)} />
            <Route path="terrain" element={page(<Terrain />)} />
            <Route path="survey" element={page(<Survey />)} />
            <Route path="methods" element={page(<Methods />)} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Route>
        </Routes>
      </HashRouter>
    </DataContext>
  );
}
