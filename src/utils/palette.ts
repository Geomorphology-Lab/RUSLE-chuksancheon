import type { Layer } from '@/types/data';

const RAMPS: Record<string, string[]> = {
  ndvi: ['#7a5230', '#b98c58', '#e6d6ab', '#b7d08a', '#6aa84f', '#2c7a3f', '#0d4a2a'],
  nbr: ['#5b3a29', '#a5714d', '#e3cfae', '#c3d6a0', '#76a86b', '#2f7657', '#114539'],
  ndmi: ['#8c5a2b', '#cfa56c', '#f0e6cf', '#b7dcd9', '#5fb0b7', '#22788f', '#0f4664'],
  burn: ['#1b7837', '#a6d096', '#e9ebdc', '#fdd687', '#f08a3c', '#c0392b', '#5d1030'],
  diverging: ['#7b2d14', '#c0603a', '#eab999', '#f0f1ef', '#a5cfd0', '#3e8f95', '#0d4f5c'],
  deficit: ['#f6f1e7', '#f0cf9b', '#e09a55', '#bd5a30', '#6f2219'],
  erosion: ['#f4f1e4', '#f3dc9b', '#efb35a', '#df7a36', '#b83d26', '#6e1420'],
  ratio: ['#1f6f8b', '#8bbfc7', '#eef0ee', '#f0c27f', '#d9702f', '#8c1f1f'],
  rain: ['#eef4f8', '#a9cde3', '#5b9fcb', '#24699f', '#0e3a66'],
  soil: ['#f7f0e1', '#e0c493', '#bb8d57', '#835331', '#4a2a1a'],
  slope: ['#f5f3ea', '#dfcf9f', '#c49a5f', '#8f5a3c', '#4c2a27'],
  elevation: ['#dfe8d8', '#a9c49a', '#d8cf9b', '#b8935f', '#8a6a52', '#efeae6'],
  gray: ['#1b2126', '#f5f7f8'],
  cyclic: ['#2f5d8a', '#7fa65a', '#e2b84a', '#b5553f', '#2f5d8a'],
  solar: ['#2f3e66', '#7c5a86', '#c97b63', '#efb75c', '#fbf0b8'],
  water: ['#eff4f6', '#a7d0d8', '#4f9fb5', '#1c6385', '#0b2f50'],
};
RAMPS.diverging_r = [...RAMPS.diverging].reverse();
RAMPS.water_r = [...RAMPS.water].reverse();

export type RGB = [number, number, number];
export const hexToRgb = (h: string): RGB => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16)) as RGB;

export function ramp(name: string): string[] { return RAMPS[name] ?? RAMPS.gray; }
export const stopsOf = (layer: Layer): string[] => layer.colors ?? ramp(layer.palette ?? 'gray');

export function sample(stops: string[], t: number): RGB {
  const x = Math.min(1, Math.max(0, t)) * (stops.length - 1), i = Math.min(stops.length - 2, Math.floor(x));
  const a = hexToRgb(stops[i]), b = hexToRgb(stops[i + 1]);
  return a.map((v, k) => Math.round(v + (b[k] - v) * (x - i))) as RGB;
}

/** Position of a value on the layer's fixed colour scale. The scale never depends on the date shown. */
export function scalePosition(layer: Layer, v: number): number {
  const [lo, hi] = layer.domain ?? [0, 1];
  if (layer.scale === 'log') return Math.log(Math.max(v, lo) / lo) / Math.log(hi / lo);
  return (v - lo) / (hi - lo);
}

export function breakIndex(breaks: number[], v: number): number {
  let i = 0;
  while (i < breaks.length - 1 && v >= breaks[i + 1]) i++;
  return i;
}

/** Colours of each class interval; the last interval is open-ended. */
export function breakColors(layer: Layer): RGB[] {
  const n = layer.breaks!.length, stops = stopsOf(layer);
  if (layer.colors?.length === n) return stops.map(hexToRgb);
  return Array.from({ length: n }, (_, i) => sample(stops, n > 1 ? i / (n - 1) : 0));
}

export function colorizer(layer: Layer): (v: number) => RGB | null {
  if (layer.kind === 'categorical') {
    const m = new Map((layer.classes ?? []).map((c) => [c.id, hexToRgb(c.color ?? '#888888')]));
    return (v) => m.get(v) ?? null;
  }
  if (layer.breaks) {
    const c = breakColors(layer), b = layer.breaks;
    return (v) => c[breakIndex(b, v)];
  }
  const stops = stopsOf(layer);
  const lut = Array.from({ length: 256 }, (_, i) => sample(stops, i / 255));
  return (v) => lut[Math.round(Math.min(1, Math.max(0, scalePosition(layer, v))) * 255)];
}

export interface LegendFilter { hidden?: number[]; range?: [number, number] }

export function passesFilter(layer: Layer, v: number, f?: LegendFilter): boolean {
  if (!f) return true;
  if (f.hidden?.length && f.hidden.includes(layer.breaks ? breakIndex(layer.breaks, v) : v)) return false;
  return !f.range || (v >= f.range[0] && v <= f.range[1]);
}

export function paint(values: Float32Array, width: number, height: number, layer: Layer, filter?: LegendFilter): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d')!, img = ctx.createImageData(width, height), color = colorizer(layer);
  for (let i = 0; i < values.length; i++) {
    const v = values[i];
    if (Number.isNaN(v) || !passesFilter(layer, v, filter)) continue;
    const c = color(v);
    if (c) img.data.set([c[0], c[1], c[2], 255], i * 4);
  }
  ctx.putImageData(img, 0, 0);
  return canvas;
}

/** Categorical series colours, assigned in this order and never cycled. */
export const SERIES = ['#257de0', '#f47230', '#00b894', '#f2a600', '#ee7fac', '#008a17', '#6a4ce2', '#ec4647'];
/** Line-weight versions of the FIREMON map colours, dark enough to read on white. */
export const SEVERITY_LINE: Record<number, string> = { 1: '#6b7c85', 2: '#cf9b00', 3: '#ec7a1f', 4: '#cf3a2b', 5: '#7f1d3a' };
