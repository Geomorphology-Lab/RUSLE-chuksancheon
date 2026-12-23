import type { Map as GlMap } from 'maplibre-gl';
import type { Tx } from '@/i18n';
import type { Dataset } from '@/services/data';
import { useApp } from '@/hooks/store';
import type { Layer } from '@/types/data';
import { saveBlob } from '@/utils/download';
import { num } from '@/utils/format';
import { breakColors, stopsOf } from '@/utils/palette';
import { digitsOf } from './value';

/** Map image with title, legend, scale bar, CRS and data-status line, so the figure stands on its own. */
export async function exportMapPng(map: GlMap, data: Dataset, layer: Layer, date: string, tx: Tx): Promise<void> {
  const src = map.getCanvas(), k = src.width / src.clientWidth, w = src.clientWidth, h = src.clientHeight, side = 210, head = 48, foot = 30;
  const out = document.createElement('canvas');
  out.width = (w + side) * k;
  out.height = (h + head + foot) * k;
  const c = out.getContext('2d')!;
  c.scale(k, k);
  c.fillStyle = '#fff';
  c.fillRect(0, 0, w + side, h + head + foot);
  c.drawImage(src, 0, head, w, h);
  const font = (px: number, weight = 400) => { c.font = `${weight} ${px}px 'IBM Plex Sans','Noto Sans CJK KR','Malgun Gothic',sans-serif`; };
  c.fillStyle = '#14283b';
  font(16, 600);
  c.fillText(`${tx(layer.title)}${layer.temporal === 'dated' ? `  ${date}` : ''}`, 10, 20);
  font(12);
  c.fillText(data.manifest.title, 10, 38);
  c.textBaseline = 'middle';

  const { overlays } = useApp.getState();
  if (overlays.sites) {
    font(11, 600);
    for (const s of data.sites?.sites ?? []) {
      if (s.lon === undefined) continue;
      const p = map.project([s.lon, s.lat!]);
      if (p.x < 0 || p.y < 0 || p.x > w - 20 || p.y > h) continue;
      c.strokeStyle = '#fff'; c.lineWidth = 3; c.strokeText(s.id, p.x + 8, p.y + head - 7);
      c.fillText(s.id, p.x + 8, p.y + head - 7);
    }
  }

  // Scale bar from the ground distance across the map centre
  const mid = h / 2, mpp = map.unproject([w / 2, mid]).distanceTo(map.unproject([w / 2 + 100, mid])) / 100;
  const nice = [50, 100, 200, 500, 1000, 2000, 5000, 10000].filter((d) => d / mpp <= 140).pop() ?? 50;
  const bar = nice / mpp;
  c.fillStyle = '#ffffffd9'; c.fillRect(8, head + h - 30, bar + 20, 24);
  c.fillStyle = '#14283b'; c.fillRect(18, head + h - 12, bar, 3);
  font(11);
  c.fillText(nice >= 1000 ? `${nice / 1000} km` : `${nice} m`, 18, head + h - 21);

  const x = w + 14;
  let y = head + 8;
  if (layer.kind === 'categorical' || layer.breaks) {
    font(12, 600); c.fillText(layer.unit && layer.unit !== '–' ? layer.unit : tx('Classes', '등급'), x, y); y += 22;
    font(12);
    const items = layer.breaks
      ? breakColors(layer).map((col, i, all) => [`rgb(${col.join()})`, i === all.length - 1 ? `≥ ${layer.breaks![i]}` : `${layer.breaks![i]} – ${layer.breaks![i + 1]}`])
      : (layer.classes ?? []).map((k2) => [k2.color ?? '#888', tx({ en: k2.en, ko: k2.ko })]);
    for (const [col, text] of items) { c.fillStyle = col; c.fillRect(x, y - 6, 13, 13); c.fillStyle = '#14283b'; c.fillText(text, x + 20, y, side - 40); y += 20; }
  } else if (layer.kind === 'continuous') {
    font(12, 600); c.fillText(layer.unit && layer.unit !== '–' ? layer.unit : tx(layer.title), x, y, side - 28); y += 14;
    const stops = stopsOf(layer), g = c.createLinearGradient(0, y + 160, 0, y);
    stops.forEach((s, i) => g.addColorStop(i / (stops.length - 1), s));
    c.fillStyle = g; c.fillRect(x, y, 16, 160);
    c.fillStyle = '#14283b'; font(11);
    const [lo, hi] = layer.domain ?? [0, 1], d = Math.min(2, digitsOf(layer));
    c.fillText(`≥ ${num(hi, d)}`, x + 24, y + 6); c.fillText(`≤ ${num(lo, d)}`, x + 24, y + 155);
  }

  const demo = data.synthetic;
  font(11, demo ? 600 : 400);
  if (demo) { c.fillStyle = '#ffe08a'; c.fillRect(0, head + h, w + side, foot); }
  c.fillStyle = demo ? '#4a3300' : '#536575';
  c.fillText(`${demo ? 'DEMO DATA: synthetic values, not observations  |  ' : data.mode === 'private' ? 'Unpublished research data  |  ' : ''}EPSG:32652, 20 m${overlays.basemap ? '  |  © OpenStreetMap contributors' : ''}`, 10, head + h + foot / 2, w + side - 20);
  const blob = await new Promise<Blob | null>((ok) => out.toBlob(ok, 'image/png'));
  if (blob) saveBlob(blob, `${demo ? 'DEMO_' : ''}${layer.id}${layer.temporal === 'dated' ? `_${date}` : ''}.png`);
}
