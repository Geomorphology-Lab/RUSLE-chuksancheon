import { useApp } from '@/hooks/store';
import { useTx } from '@/i18n';
import type { Layer } from '@/types/data';
import { num } from '@/utils/format';
import { breakColors, stopsOf } from '@/utils/palette';
import { digitsOf } from './value';

/** Legend that also filters the map: classes toggle, continuous scales take a value range. */
export function Legend({ layer, className = '' }: { layer: Layer; className?: string }) {
  const tx = useTx();
  const { filters, setFilter } = useApp();
  const f = filters[layer.id];
  if (layer.kind === 'rgb') return layer.note ? <p className={`text-[12.5px] text-muted ${className}`}>{tx(layer.note)}</p> : null;
  if (layer.kind === 'vector') return null;

  const unit = layer.unit && layer.unit !== '–' ? ` (${layer.unit})` : '';
  const items = layer.kind === 'categorical'
    ? (layer.classes ?? []).map((c) => ({ id: c.id, color: c.color ?? '#888', label: tx({ en: c.en, ko: c.ko }), hint: c.key ? `${c.min === null ? '<' : num(c.min!, 2)}${c.min !== null && c.max !== null ? '–' : ''}${c.max === null ? '+' : ` ${num(c.max!, 2)}`}` : '' }))
    : layer.breaks ? breakColors(layer).map((c, i, all) => ({ id: i, color: `rgb(${c.join()})`, hint: '', label: i === all.length - 1 ? `≥ ${layer.breaks![i]}` : `${layer.breaks![i]} – ${layer.breaks![i + 1]}` })) : null;
  const toggle = (id: number) => {
    const hidden = f?.hidden?.includes(id) ? f.hidden.filter((x) => x !== id) : [...(f?.hidden ?? []), id];
    setFilter(layer.id, hidden.length ? { hidden } : undefined);
  };
  const [lo, hi] = (layer.domain ?? [0, 1]).map((v) => +v.toPrecision(6));
  const bound = (i: 0 | 1, raw: string) => {
    if (raw === '' || !Number.isFinite(+raw)) return;
    const r: [number, number] = [...(f?.range ?? [lo, hi])];
    r[i] = +raw;
    setFilter(layer.id, { range: r });
  };

  return (
    <div className={`text-[12.5px] ${className}`} data-testid="legend">
      <div className="mb-1 flex items-baseline justify-between gap-2">
        <span className="font-medium">{tx(layer.title)}<span className="font-normal text-muted">{unit}</span></span>
        {f && <button type="button" className="text-teal underline underline-offset-2" onClick={() => setFilter(layer.id, undefined)}>{tx('Show all', '전체 표시')}</button>}
      </div>
      {items ? (
        <ul className="grid gap-px">
          {items.map((c) => (
            <li key={c.id}>
              <button type="button" aria-pressed={!f?.hidden?.includes(c.id)} onClick={() => toggle(c.id)} className={`flex w-full items-center gap-2 py-0.5 text-left hover:bg-sunken ${f?.hidden?.includes(c.id) ? 'opacity-35' : ''}`}>
                <span className="size-3.5 shrink-0 border border-ink/25" style={{ background: c.color }} />
                <span className={layer.breaks ? 'num' : ''}>{c.label}</span><span className="num ml-auto text-muted">{c.hint}</span>
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <>
          <div className="h-3 border border-ink/25" style={{ background: `linear-gradient(90deg, ${stopsOf(layer).join()})` }} />
          <div className="num mt-0.5 flex justify-between text-[11.5px]"><span>≤ {num(lo, Math.min(2, digitsOf(layer)))}</span>{layer.scale === 'log' && <span className="font-sans text-muted">{tx('log scale', '로그 척도')}</span>}<span>≥ {num(hi, Math.min(2, digitsOf(layer)))}</span></div>
          <div className="mt-1.5 flex items-center gap-1.5 text-muted">
            {tx('Show', '표시 범위')}
            {([0, 1] as const).map((i) => (
              <input key={`${layer.id}${i}${f ? '' : 'x'}`} type="number" step="any" defaultValue={f?.range?.[i] ?? (i ? hi : lo)} onChange={(e) => bound(i, e.target.value)}
                aria-label={i ? tx('Maximum shown', '표시 최댓값') : tx('Minimum shown', '표시 최솟값')} className="num h-7 w-full min-w-0 rounded-sm border border-line bg-panel px-1.5 text-ink" />
            ))}
          </div>
        </>
      )}
    </div>
  );
}
