import { BarChart3, Camera, CloudRain, Database, FlaskConical, Layers, LayoutDashboard, Menu, Mountain, Sprout, TriangleAlert, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { NavLink, Outlet, useLocation } from 'react-router-dom';
import { ViewControls } from '@/components/contract';
import { DateSelect } from '@/components/controls';
import { Segmented } from '@/components/ui';
import { project } from '@/config';
import { useData } from '@/hooks/data';
import { useApp } from '@/hooks/store';
import { useTx } from '@/i18n';
import { LAB } from '@/services/data';

const NAV = [
  ['/', LayoutDashboard, 'Overview', '개요'], ['/map', Layers, 'Map Explorer', '지도 탐색'], ['/vegetation', Sprout, 'Vegetation Recovery', '식생 회복'],
  ['/erosion', BarChart3, 'Soil Erosion', '토양침식'], ['/meteorology', CloudRain, 'Meteorology', '기상'], ['/sites', FlaskConical, 'Sampling Sites', '채취지점'],
  ['/terrain', Mountain, 'Terrain Analysis', '지형 분석'], ['/survey', Camera, 'Field Survey', '현장조사'], ['/methods', Database, 'Data & Methods', '자료 및 방법'],
] as const;

export function AppLayout() {
  const tx = useTx();
  const { lang, set } = useApp();
  const { mode, manifest, synthetic, sources } = useData();
  const [open, setOpen] = useState(false);
  const { pathname } = useLocation();
  useEffect(() => { document.documentElement.lang = lang; }, [lang]);
  useEffect(() => { window.scrollTo(0, 0); }, [pathname]);

  return (
    <div className="flex min-h-dvh flex-col">
      <a href="#main" onClick={(e) => { e.preventDefault(); document.getElementById('main')?.focus(); }} className="sr-only focus:not-sr-only focus:absolute focus:z-50 focus:bg-panel focus:p-2">{tx('Skip to content', '본문으로 이동')}</a>
      <header className="sticky top-0 z-30">
        <div className="flex items-center gap-3 bg-navy px-3 py-2 text-white">
          <button type="button" className="-ml-1 flex size-10 items-center justify-center lg:hidden" aria-expanded={open} aria-controls="nav" aria-label={tx('Menu', '메뉴')} onClick={() => setOpen(!open)}>{open ? <X size={20} /> : <Menu size={20} />}</button>
          <div className="min-w-0 flex-1">
            <div className="truncate text-[15px] font-semibold">{project.name}</div>
            <div className="hidden truncate text-[12px] text-white/75 sm:block">{project.subtitle}</div>
          </div>
          <div className="flex shrink-0 rounded-sm border border-white/35" role="group" aria-label={tx('Language', '언어')}>
            {(['en', 'ko'] as const).map((l) => <button key={l} type="button" lang={l} aria-pressed={lang === l} onClick={() => set({ lang: l })} className={`h-8 px-2.5 ${lang === l ? 'bg-white text-navy' : 'hover:bg-white/10'}`}>{l === 'en' ? 'EN' : '한국어'}</button>)}
          </div>
        </div>
        {mode === 'private' && (
          <div role="note" data-testid="private-banner" className="border-b border-line bg-teal-soft px-3 py-1 text-[13px]"><strong>PRIVATE RESEARCH DATA</strong> {LAB ? <>{tx('Unpublished. For members of the lab. Do not pass on screenshots or files.', '미공개 연구자료입니다. 연구실 내부용이며 화면과 파일을 외부에 전달하지 마십시오.')} <a href="/logout" className="ml-1 underline">{tx('Sign out', '로그아웃')}</a></> : tx('Unpublished. Visible only on this computer and not part of any build.', '미공개 연구자료입니다. 이 컴퓨터에서만 보이며 배포 빌드에 포함되지 않습니다.')}</div>
        )}
        {synthetic ? (
          <div role="note" data-testid="demo-banner" className="flex items-center gap-2 border-b border-[#d9b44a] bg-demo px-3 py-1 text-[13px] text-demo-ink">
            <TriangleAlert size={15} className="shrink-0" aria-hidden />
            <span><strong>{tx('Demonstration Mode', '데모 모드')} · DEMO DATA</strong> {tx('Synthetic data for interface demonstration.', '화면 시연을 위한 합성 데이터입니다.')} <span className="max-sm:hidden">{tx('Not observations of the Chuksancheon watershed.', '축산천 유역의 관측 결과가 아닙니다.')}</span></span>
          </div>
        ) : manifest.status === 'empty' ? (
          <div role="note" className="border-b border-line bg-panel px-3 py-1 text-[13px]">{tx('No approved research data has been connected yet.', '연결된 연구자료가 아직 없습니다.')}</div>
        ) : mode === 'production' && <div role="note" data-testid="public-banner" className="border-b border-line bg-panel px-3 py-1 text-[13px]"><strong>PUBLIC DATA</strong> {tx('Approved for publication.', '공개 승인된 자료입니다.')}</div>}
      </header>
      <div className="flex flex-1">
        <nav id="nav" aria-label={tx('Pages', '페이지')} className={`${open ? 'block' : 'hidden'} fixed inset-0 top-14 z-20 overflow-y-auto bg-panel pt-8 lg:static lg:block lg:overflow-visible lg:w-48 lg:shrink-0 lg:border-r lg:border-line lg:pt-0`}>
          <ul className="py-2 lg:sticky lg:top-24">
            {NAV.map(([to, Icon, en, ko]) => (
              <li key={to}>
                <NavLink to={to} end onClick={() => setOpen(false)} className={({ isActive }) => `flex items-center gap-2.5 border-l-[3px] px-3 py-2 max-lg:py-3 ${isActive ? 'border-teal bg-teal-soft font-medium text-navy' : 'border-transparent text-ink hover:bg-sunken'}`}>
                  <Icon size={16} aria-hidden className="shrink-0" />{tx(en, ko)}
                </NavLink>
              </li>
            ))}
          </ul>
        </nav>
        <div className="flex min-w-0 flex-1 flex-col">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 border-b border-line bg-sunken px-3 py-1.5">
            <DateSelect />
            <ViewControls />
            {sources.length > 1 && (
              <div className="ml-auto flex items-center gap-1.5"><span className="hidden text-muted sm:inline">{tx('Dataset', '자료')}</span>
                <Segmented label={tx('Dataset', '자료')} value={mode} onChange={(source) => set({ source, pixel: null, polygon: [], drawing: false })} options={[...sources].reverse().map((s) => ({ value: s, label: { demo: 'Demo', production: 'Public', private: 'Private' }[s] }))} />
              </div>
            )}
          </div>
          <main id="main" tabIndex={-1} className="min-w-0 flex-1 space-y-3 p-3 outline-none"><Outlet /></main>
          <footer className="border-t border-line px-3 py-2 text-[12px] text-muted">
            {tx('RUSLE results are estimates of potential soil loss, not measured sediment yield.', 'RUSLE 결과는 잠재 토양유실량 추정치이며 실측 토사유출량이 아닙니다.')}
          </footer>
        </div>
      </div>
    </div>
  );
}
