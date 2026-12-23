import type { Layer, LayerClass } from '@/types/data';
import { sample } from '@/utils/palette';
import { norm, type Row } from './fields';

const HEX = /^#[0-9a-f]{6}$/i;
const hex = (c: unknown): string | null => {
  if (Array.isArray(c) && c.length >= 3) return `#${c.slice(0, 3).map((v) => Math.round(+v).toString(16).padStart(2, '0')).join('')}`;
  const s = String(c ?? '').trim();
  return HEX.test(s) ? s.toLowerCase() : /^#[0-9a-f]{3}$/i.test(s) ? `#${[...s.slice(1)].map((x) => x + x).join('')}`.toLowerCase() : null;
};
const n = (v: unknown) => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
const get = (o: Row, ...keys: string[]) => { const m = new Map(Object.entries(o).map(([k, v]) => [norm(k), v])); return keys.map((k) => m.get(k)).find((v) => v !== undefined && v !== null); };

const SUP: Record<string, string> = { '-': '⁻', '0': '⁰', '1': '¹', '2': '²', '3': '³' };
/** 't/ha/yr', 't ha-1 yr-1' and 't ha^-1 yr^-1' -> 't ha⁻¹ yr⁻¹', the form used in the UI. */
export function unitText(raw: string): string {
  const s = raw.trim();
  if (/^(-|–|1|none|unitless|dimensionless|ratio)$/i.test(s)) return '–';
  if (/^(deg|degrees?)$/i.test(s)) return '°';
  const [head, ...per] = s.split('/');
  const powers = [head, ...per.map((p) => `${p.trim()}-1`)].join(' ');
  return powers.replace(/([a-z])\^?(-?[0-3])(?![0-9])/gi, (_, u: string, e: string) => u + [...e].map((c) => SUP[c]).join('')).replace(/^Mg(?= )/, 't');
}

/** Package legend -> the UI's scale. Returns nothing when the legend cannot be read, so the registry default stays. */
export function readLegend(legend: unknown): Partial<Layer> {
  if (!legend || typeof legend !== 'object') return {};
  const o = (Array.isArray(legend) ? { entries: legend } : legend) as Row, type = norm(get(o, 'type', 'kind'));
  const items = [get(o, 'classes'), get(o, 'entries'), get(o, 'items'), get(o, 'stops')].find(Array.isArray) as unknown[] | undefined;
  const entries = (items ?? []).filter((x): x is Row => !!x && typeof x === 'object' && !Array.isArray(x)).map((x) => ({ x, color: hex(get(x, 'color', 'colour', 'hex')) }));

  if (entries.length && entries.every((e) => e.color)) {
    const value = entries.map(({ x }) => n(get(x, 'value', 'id', 'class', 'class_id', 'code')));
    const lows = entries.map(({ x }) => n(get(x, 'min', 'from', 'lower')));
    const categorical = /categor|class|discrete|qualitative/.test(type) || (!type && !!get(o, 'classes'));
    if (categorical && value.every((v) => v !== null)) {
      const classes: LayerClass[] = entries.map(({ x, color }, i) => {
        const any = String(get(x, 'label', 'name') ?? value[i]);
        return { id: value[i]!, color: color!, en: String(get(x, 'label_en', 'name_en') ?? any), ko: String(get(x, 'label_ko', 'name_ko') ?? any) };
      });
      return { kind: 'categorical', classes, breaks: undefined, colors: undefined };
    }
    if (lows.slice(1).every((v) => v !== null) && entries.length > 1) return { kind: 'continuous', breaks: lows.map((v) => v ?? 0), colors: entries.map((e) => e.color!), classes: undefined };
    if (value.every((v) => v !== null) && entries.length > 1) return ramped(value as number[], entries.map((e) => e.color!));
  }
  const range = [get(o, 'domain'), get(o, 'range')].find(Array.isArray) as unknown[] | undefined;
  const lo = n(get(o, 'min', 'vmin') ?? range?.[0]), hi = n(get(o, 'max', 'vmax') ?? range?.[1]);
  const colors = ([get(o, 'colors'), get(o, 'colours'), get(o, 'palette')].find(Array.isArray) as unknown[] | undefined)?.map(hex);
  const breaks = ([get(o, 'breaks'), get(o, 'bounds')].find(Array.isArray) as unknown[] | undefined)?.map(n);
  if (breaks?.length && breaks.every((b) => b !== null)) {
    const lower = (colors?.length === breaks.length - 1 ? breaks.slice(0, -1) : breaks) as number[];
    return { kind: 'continuous', breaks: lower, ...(colors?.every(Boolean) && colors.length ? { colors: colors as string[] } : {}) };
  }
  return { ...(lo !== null && hi !== null && hi > lo ? { domain: [lo, hi] as [number, number], breaks: undefined } : {}), ...(colors && colors.length > 1 && colors.every(Boolean) ? { colors: colors as string[] } : {}) };
}

/** Unevenly spaced colour stops resampled to the even spacing the painter uses. */
function ramped(at: number[], colors: string[]): Partial<Layer> {
  const lo = at[0], hi = at[at.length - 1];
  if (!(hi > lo)) return {};
  const out = Array.from({ length: 33 }, (_, k) => {
    const v = lo + ((hi - lo) * k) / 32;
    let i = 0;
    while (i < at.length - 2 && v > at[i + 1]) i++;
    const t = at[i + 1] > at[i] ? (v - at[i]) / (at[i + 1] - at[i]) : 1;
    return `#${sample([colors[i], colors[i + 1]], t).map((c) => c.toString(16).padStart(2, '0')).join('')}`;
  });
  return { kind: 'continuous', domain: [lo, hi], breaks: undefined, colors: out };
}
