import { ChevronLeft, ChevronRight, Pause, Play } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useListedLayers } from '@/components/contract';
import { useData, useDate } from '@/hooks/data';
import { useApp } from '@/hooks/store';
import { useTx } from '@/i18n';
import type { ConditionKey } from '@/types/data';
import { Field, Segmented } from './ui';

export function useDateLabel() {
  const { manifest } = useData();
  return (d: string) => {
    const keys = (Object.entries(manifest.conditions) as [ConditionKey, string | null][]).filter(([, v]) => v === d).map(([k]) => k);
    return keys.length ? `${d} (${keys.join(', ')})` : d;
  };
}

export function DateSelect() {
  const tx = useTx();
  const { manifest } = useData();
  const date = useDate(), set = useApp((s) => s.set), label = useDateLabel();
  return (
    <Field label={tx('Date', '날짜')}>
      <select className="control num" value={date} disabled={!manifest.dates.length} onChange={(e) => set({ date: e.target.value })} data-testid="date-select">
        {!manifest.dates.length && <option value="">{tx('No observations', '관측 없음')}</option>}
        {[...manifest.dates].reverse().map((d) => <option key={d.date} value={d.date}>{label(d.date)}{d.valid ? '' : ` · ${tx('low coverage', '유효면적 부족')}`}</option>)}
      </select>
    </Field>
  );
}

/** `all` also lists the layers that the method version filter hides, for comparisons. */
export function LayerSelect({ value, onChange, all = false }: { value: string; onChange: (id: string) => void; all?: boolean }) {
  const tx = useTx();
  const { manifest } = useData(), listed = useListedLayers(), layers = all ? manifest.layers : listed;
  return (
    <Field label={tx('Layer', '레이어')}>
      <select className="control" value={value} onChange={(e) => onChange(e.target.value)} data-testid="layer-select">
        {manifest.groups.map((g) => {
          const items = layers.filter((l) => l.group === g.id && l.kind !== 'vector');
          return items.length ? <optgroup key={g.id} label={tx(g.title)}>{items.map((l) => <option key={l.id} value={l.id}>{tx(l.title)}</option>)}</optgroup> : null;
        })}
      </select>
    </Field>
  );
}

export function OpacitySlider() {
  const tx = useTx();
  const { opacity, set } = useApp();
  return (
    <Field label={tx('Opacity', '불투명도')}>
      <input type="range" min={0} max={1} step={0.05} value={opacity} onChange={(e) => set({ opacity: +e.target.value })} className="w-24 min-w-0" />
      <span className="num w-10 text-right">{Math.round(opacity * 100)}%</span>
    </Field>
  );
}

/** Slider over the actual observation dates, with playback of the valid ones. */
export function DateSlider() {
  const tx = useTx();
  const { manifest } = useData();
  const date = useDate(), set = useApp((s) => s.set), label = useDateLabel();
  const [playing, setPlaying] = useState(false);
  const dates = manifest.dates, i = Math.max(0, dates.findIndex((d) => d.date === date));

  useEffect(() => {
    if (!playing) return;
    const valid = dates.filter((d) => d.valid).map((d) => d.date);
    const id = setTimeout(() => {
      const next = valid.find((d) => d > date);
      set({ date: next ?? valid[0] });
    }, 1100);
    return () => clearTimeout(id);
  }, [playing, date, dates, set]);

  if (!dates.length) return null;
  const step = (k: number) => { setPlaying(false); set({ date: dates[Math.min(dates.length - 1, Math.max(0, i + k))].date }); };
  return (
    <div className="flex items-center gap-2">
      <button type="button" className="btn !px-2" onClick={() => setPlaying(!playing)} aria-label={playing ? tx('Pause', '일시정지') : tx('Play dates', '시계열 재생')} data-testid="play">{playing ? <Pause size={15} /> : <Play size={15} />}</button>
      <button type="button" className="btn !px-1.5" onClick={() => step(-1)} disabled={i === 0} aria-label={tx('Previous date', '이전 날짜')}><ChevronLeft size={15} /></button>
      <input type="range" className="min-w-0 flex-1" min={0} max={dates.length - 1} step={1} value={i} aria-label={tx('Observation date', '관측일')} aria-valuetext={label(date)}
        onChange={(e) => { setPlaying(false); set({ date: dates[+e.target.value].date }); }} data-testid="date-slider" />
      <button type="button" className="btn !px-1.5" onClick={() => step(1)} disabled={i === dates.length - 1} aria-label={tx('Next date', '다음 날짜')}><ChevronRight size={15} /></button>
      <span className="num hidden w-48 whitespace-nowrap text-right sm:block">{label(date)}</span>
    </div>
  );
}

export function IndexPicker<T extends string>({ value, onChange, options }: { value: T; onChange: (v: T) => void; options: readonly T[] }) {
  const tx = useTx();
  return <Segmented label={tx('Index', '지수')} value={value} onChange={onChange} options={options.map((o) => ({ value: o, label: o.toUpperCase() }))} />;
}
