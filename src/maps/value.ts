import type { Tx } from '@/i18n';
import type { Layer } from '@/types/data';
import { num } from '@/utils/format';

export const digitsOf = (l: Layer) => l.digits ?? 3;

export function displayValue(layer: Layer, v: number, tx: Tx): string {
  if (Number.isNaN(v)) return 'NoData';
  if (layer.kind === 'categorical') {
    const c = layer.classes?.find((k) => k.id === v);
    return c ? tx({ en: c.en, ko: c.ko }) : String(v);
  }
  return num(v, digitsOf(layer)) + (layer.unit && layer.unit !== '–' ? ` ${layer.unit}` : '');
}
