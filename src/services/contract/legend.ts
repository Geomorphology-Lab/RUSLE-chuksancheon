import type { Layer } from '@/types/data';
import { sample } from '@/utils/palette';
import type { ContractLayer } from './types';

const SUP: Record<string, string> = { '-': '⁻', '0': '⁰', '1': '¹', '2': '²', '3': '³' };
/** 't ha-1 yr-1 (conditional)' -> 't ha⁻¹ yr⁻¹'. The remark in brackets is shown with the layer details instead. */
export function unitText(raw: string | null): string | undefined {
  if (raw === null) return undefined;
  const s = raw.replace(/\s*\((assumed|conditional)[^)]*\)/i, '').replace(/,\s*conditional\)/i, ')').trim().replace(/\s+per (\d+ (?:d|yr))$/i, ' / $1');
  if (/^(-|–|1|index|class|ratio)?$/i.test(s)) return '–';
  if (/^deg/i.test(s)) return '°';
  return s.replace(/\s*\((\d+ d)\)/, ' / $1').replace(/([a-z])\^?(-?[0-3])(?![0-9])/gi, (_, u: string, e: string) => u + [...e].map((c) => SUP[c]).join(''));
}

/** Contract legend -> the scale used for the legend panel and for painting filtered values. */
export function readLegend(l: ContractLayer['legend']): Partial<Layer> {
  if (l.type === 'rgb') return { kind: 'rgb' };
  if (l.classes) return { kind: 'categorical', classes: l.classes.map((c) => ({ id: c.value, en: c.label_en, ko: c.label_ko, color: c.color })) };
  const s = l.stops ?? [], lo = s[0]?.value, hi = s.at(-1)?.value;
  if (s.length < 2 || !(hi! > lo)) return { kind: 'continuous', ...(s.length ? { domain: [lo, lo + 1] as [number, number], colors: [s[0].color, s[0].color] } : {}) };
  const log = l.scale === 'log' && lo > 0, at = (v: number) => (log ? Math.log(v / lo) / Math.log(hi! / lo) : (v - lo) / (hi! - lo));
  // Colour stops resampled to the even spacing the painter uses.
  const pos = s.map((x) => at(x.value)), colors = Array.from({ length: 33 }, (_, k) => {
    const t = k / 32;
    let i = 0;
    while (i < s.length - 2 && t > pos[i + 1]) i++;
    return `#${sample([s[i].color, s[i + 1].color], (t - pos[i]) / (pos[i + 1] - pos[i])).map((c) => c.toString(16).padStart(2, '0')).join('')}`;
  });
  return { kind: 'continuous', domain: [lo, hi!], colors, scale: log ? 'log' : undefined };
}
