import { CircleOff, Download } from 'lucide-react';
import type { ReactNode } from 'react';
import { useTx } from '@/i18n';
import { NONE } from '@/utils/format';

export function Panel({ title, sub, actions, children, className = '', flush = false }: {
  title?: ReactNode; sub?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string; flush?: boolean;
}) {
  return (
    <section className={`flex min-w-0 flex-col rounded-sm border border-line bg-panel ${className}`}>
      {(title || actions) && (
        <header className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5 border-b border-line px-3 py-2">
          <div className="min-w-0">
            <h2 className="font-semibold text-navy">{title}</h2>
            {sub && <p className="text-[12.5px] text-muted">{sub}</p>}
          </div>
          {actions && <div className="flex min-w-0 max-w-full flex-wrap items-center gap-1.5">{actions}</div>}
        </header>
      )}
      <div className={`min-h-0 flex-1 ${flush ? '' : 'p-3'}`}>{children}</div>
    </section>
  );
}

export function Unavailable({ reason, className = '' }: { reason?: ReactNode; className?: string }) {
  const tx = useTx();
  return (
    <div role="status" className={`flex h-full min-h-24 flex-col items-center justify-center gap-1 bg-sunken p-4 text-center text-muted ${className}`}>
      <CircleOff size={18} aria-hidden />
      <strong className="font-medium text-ink">{tx('Data unavailable', '자료 없음')}</strong>
      {reason && <span className="max-w-md text-[12.5px]">{reason}</span>}
    </div>
  );
}

export function Loading({ className = '' }: { className?: string }) {
  const tx = useTx();
  return <div role="status" className={`flex h-full min-h-24 items-center justify-center text-muted ${className}`}>{tx('Loading…', '불러오는 중…')}</div>;
}

export function Segmented<T extends string>({ value, options, onChange, label }: {
  value: T; options: { value: T; label: string; disabled?: boolean }[]; onChange: (v: T) => void; label: string;
}) {
  return (
    <div role="radiogroup" aria-label={label} className="inline-flex max-w-full overflow-x-auto rounded-sm border border-line">
      {options.map((o) => (
        <button key={o.value} type="button" role="radio" aria-checked={o.value === value} disabled={o.disabled} onClick={() => onChange(o.value)}
          className={`h-8 whitespace-nowrap border-l border-line px-2.5 first:border-l-0 disabled:opacity-45 max-md:h-[2.6rem] ${o.value === value ? 'bg-navy text-white' : 'bg-panel hover:bg-sunken'}`}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function Field({ label, children }: { label: string; children: ReactNode }) {
  return <label className="flex min-w-0 max-w-full items-center gap-1.5"><span className="shrink-0 text-muted">{label}</span>{children}</label>;
}

export function CsvButton({ onClick, label = 'CSV', disabled }: { onClick: () => void; label?: string; disabled?: boolean }) {
  return <button type="button" className="btn" onClick={onClick} disabled={disabled}><Download size={14} aria-hidden />{label}</button>;
}

export function Note({ children }: { children: ReactNode }) {
  return <p className="border-l-2 border-teal bg-teal-soft/50 px-3 py-2 text-[13px]">{children}</p>;
}

export function KeyValue({ rows }: { rows: [ReactNode, ReactNode, ReactNode?][] }) {
  return (
    <dl className="grid content-start grid-cols-[minmax(5.5rem,1fr)_minmax(0,auto)] text-[13px]">
      {rows.map(([k, v, unit], i) => (
        <div key={i} className="col-span-2 grid grid-cols-subgrid items-baseline gap-3 border-b border-line/60 py-1 last:border-0">
          <dt className="text-muted">{k}</dt>
          <dd className="num text-right">{v ?? NONE}{unit && v !== NONE ? <span className="ml-1 text-[11.5px] text-muted">{unit}</span> : null}</dd>
        </div>
      ))}
    </dl>
  );
}

export function PageHead({ title, sub, children }: { title: string; sub: string; children?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-2">
      <div className="min-w-0"><h1 className="text-[1.3rem] font-semibold text-navy">{title}</h1><p className="max-w-[80ch] text-[13px] text-muted">{sub}</p></div>
      {children && <div className="flex flex-wrap items-center gap-2">{children}</div>}
    </div>
  );
}
