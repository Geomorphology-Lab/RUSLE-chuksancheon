import type { Map as GlMap } from 'maplibre-gl';
import { Columns2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Loading } from '@/components/ui';
import { useTx } from '@/i18n';
import { LazyMap } from './LazyMap';
import type { CameraLink } from './MapView';

interface Side { layerId: string; date: string }

/** Two maps on one camera, divided by a line that can be dragged or moved with the arrow keys. */
export function Swipe({ left, right, className = '', onReady }: { left: Side; right: Side; className?: string; onReady?: (m: GlMap | null) => void }) {
  const tx = useTx(), box = useRef<HTMLDivElement>(null), [cut, setCut] = useState(50), [link, setLink] = useState<CameraLink | null>(null);
  useEffect(() => { let live = true; void import('./MapView').then((m) => { if (live) setLink(new m.CameraLink()); }); return () => { live = false; }; }, []);
  const clamp = (v: number) => Math.min(98, Math.max(2, v)), drag = (x: number) => { const r = box.current!.getBoundingClientRect(); setCut(clamp((100 * (x - r.left)) / r.width)); };
  return (
    <div ref={box} className={`relative ${className}`}>
      {!link ? <Loading /> : (
        <>
          <LazyMap {...right} className="h-full" link={link} onReady={onReady} />
          <div className="pointer-events-none absolute inset-0" style={{ clipPath: `inset(0 ${100 - cut}% 0 0)` }}>
            <LazyMap {...left} className="pointer-events-auto h-full" link={link} controls={false} />
          </div>
          <div role="slider" tabIndex={0} aria-label={tx('Swipe position', '비교 경계 위치')} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(cut)} data-testid="swipe"
            className="absolute inset-y-0 z-10 flex w-9 -translate-x-1/2 cursor-ew-resize touch-none items-center justify-center" style={{ left: `${cut}%` }}
            onPointerDown={(e) => e.currentTarget.setPointerCapture(e.pointerId)} onPointerMove={(e) => { if (e.buttons) drag(e.clientX); }}
            onKeyDown={(e) => { const k = e.key === 'ArrowLeft' ? -2 : e.key === 'ArrowRight' ? 2 : 0; if (k) { e.preventDefault(); setCut((c) => clamp(c + k)); } }}>
            <span className="absolute inset-y-0 w-0.5 bg-navy" /><span className="relative rounded-sm border border-navy bg-panel px-0.5 py-1.5 text-navy"><Columns2 size={14} /></span>
          </div>
        </>
      )}
    </div>
  );
}
