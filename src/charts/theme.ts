import { num } from '@/utils/format';

export const INK = '#14283b', MUTED = '#536575', GRID = '#e3e8eb', AXIS = '#a9b5bd', TEAL = '#0b7476', NAVY = '#12324d';
export const FONT = "'IBM Plex Sans','Apple SD Gothic Neo','Malgun Gothic','Noto Sans KR','Noto Sans CJK KR',sans-serif";

export const base = {
  animation: false,
  useUTC: true,
  textStyle: { fontFamily: FONT, fontSize: 12, color: MUTED },
};

export const tooltip = {
  confine: true, backgroundColor: '#ffffff', borderColor: '#cfd7dc', borderWidth: 1, padding: [6, 9],
  extraCssText: 'box-shadow:0 1px 4px #14283b26;border-radius:2px', textStyle: { color: INK, fontSize: 12, fontFamily: FONT },
};

export const valueAxis = (name: string, extra: object = {}) => ({
  type: 'value' as const, name, nameTextStyle: { color: MUTED, fontSize: 12, align: 'left' as const }, nameGap: 20, scale: true,
  axisLabel: { color: MUTED, fontSize: 11.5, formatter: (v: number) => axisNum(v) }, splitLine: { lineStyle: { color: GRID } }, axisLine: { show: false }, axisTick: { show: false }, ...extra,
});
export const axisNum = (v: number) => (Math.abs(v) >= 1000 ? num(v, 0) : String(+v.toFixed(3)).replace('-', '−'));

export const timeAxis = (extra: object = {}) => ({
  type: 'time' as const, axisLine: { lineStyle: { color: AXIS } }, axisTick: { lineStyle: { color: AXIS } },
  axisLabel: { color: MUTED, fontSize: 11.5, hideOverlap: true, formatter: { year: '{yyyy}', month: '{yyyy}-{MM}', day: '{MM}-{dd}', hour: '{HH}:{mm}' } },
  splitLine: { show: false }, ...extra,
});
/** Room before the first observation, so that its label does not sit on the y axis. */
export const padStart = { min: (v: { min: number; max: number }) => v.min - (v.max - v.min) * 0.04 };
export const zoomSlider = (extra: object = {}) => ({ type: 'slider' as const, height: 18, bottom: 4, borderColor: AXIS, fillerColor: '#0b747622', moveHandleSize: 0, labelFormatter: (v: number) => new Date(v).toISOString().slice(0, 10), ...extra });

export const categoryAxis = (data: string[], extra: object = {}) => ({
  type: 'category' as const, data, axisLine: { lineStyle: { color: AXIS } }, axisTick: { show: false }, axisLabel: { color: INK, fontSize: 12, interval: 0, hideOverlap: false }, ...extra,
});

/** Names that sit under the axis, centred. */
export const below = (name: string) => ({ name, nameLocation: 'middle' as const, nameGap: 28, nameTextStyle: { color: MUTED, fontSize: 12 } });

export const legend = (extra: object = {}) => ({ type: 'scroll' as const, top: 0, left: 0, itemWidth: 14, itemHeight: 8, itemGap: 14, textStyle: { color: INK, fontSize: 12 }, ...extra });

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
export const tipRow = (color: string | undefined, name: string, value: string) =>
  `<div style="display:flex;gap:14px;justify-content:space-between"><span>${color ? `<i style="display:inline-block;width:8px;height:8px;margin-right:6px;background:${color}"></i>` : ''}${esc(name)}</span><b style="font-family:'IBM Plex Mono',monospace;font-weight:500">${esc(value)}</b></div>`;
export const tipHead = (s: string) => `<div style="margin-bottom:3px;font-weight:600">${esc(s)}</div>`;

export const refLine = (x: number, name: string, color = MUTED, position: 'end' | 'insideEndTop' = 'end') => ({
  xAxis: x, name, lineStyle: { color, type: 'dashed' as const, width: 1.2 }, // PRE and POST are 25 days apart, so their labels point away from each other.
  label: { formatter: name, color: INK, fontSize: 11, position,
    // AFTER sits inside the plot, so it never meets POST when the axis covers many years.
    distance: name === 'AFTER' ? -14 : 3, padding: name === 'AFTER' ? [0, 0, 0, 4] : 0, align: name === 'PRE' ? 'right' as const : 'left' as const },
});
