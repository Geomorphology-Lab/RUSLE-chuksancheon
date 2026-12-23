import { BarChart, BoxplotChart, CustomChart, HeatmapChart, LineChart, ScatterChart } from 'echarts/charts';
import {
  AxisPointerComponent, DataZoomComponent, GridComponent, LegendComponent, MarkAreaComponent, MarkLineComponent, PolarComponent, TitleComponent,
  TooltipComponent, VisualMapComponent,
} from 'echarts/components';
import * as echarts from 'echarts/core';
import type { EChartsCoreOption, EChartsType } from 'echarts/core';
import { CanvasRenderer } from 'echarts/renderers';
import { useEffect, useRef } from 'react';

echarts.use([
  LineChart, BarChart, ScatterChart, BoxplotChart, HeatmapChart, CustomChart, GridComponent, PolarComponent, TooltipComponent, LegendComponent,
  DataZoomComponent, MarkLineComponent, MarkAreaComponent, VisualMapComponent, AxisPointerComponent, TitleComponent, CanvasRenderer,
]);

export type Option = EChartsCoreOption;

interface Props {
  option: Option;
  height: number | string;
  /** Required: what the chart shows, for screen readers. */
  label: string;
  /** Axis value (x) under a click anywhere in the plot. */
  onPick?: (x: number) => void;
  grids?: number;
  className?: string;
}

export function EChart({ option, height, label, onPick, grids = 1, className = '' }: Props) {
  const el = useRef<HTMLDivElement>(null);
  const chart = useRef<EChartsType | null>(null);
  const pick = useRef(onPick);
  const touched = useRef(false);
  useEffect(() => { pick.current = onPick; }, [onPick]);

  useEffect(() => {
    const node = el.current!;
    const c = echarts.init(node, undefined, { renderer: 'canvas' });
    chart.current = c;
    const ro = new ResizeObserver(() => c.resize());
    ro.observe(node);
    c.on('datazoom', () => { touched.current = true; });
    c.getZr().on('click', (e: { offsetX: number; offsetY: number }) => {
      if (!pick.current) return;
      for (let i = 0; i < Number(node.dataset.grids); i++) {
        if (!c.containPixel({ gridIndex: i }, [e.offsetX, e.offsetY])) continue;
        const p = c.convertFromPixel({ gridIndex: i }, [e.offsetX, e.offsetY]) as number[];
        pick.current(p[0]);
        return;
      }
    });
    return () => { ro.disconnect(); c.dispose(); chart.current = null; };
  }, []);

  useEffect(() => {
    const c = chart.current;
    if (!c) return;
    // Keep the reader's zoom when only the highlighted date or the language changed.
    type Zoom = { startValue?: number; endValue?: number; start?: number; end?: number };
    const next = option as { dataZoom?: Zoom[] }, before = (c.getOption() as { dataZoom?: Zoom[] } | undefined)?.dataZoom;
    const keep = next.dataZoom && before?.length === next.dataZoom.length && touched.current;
    c.setOption(keep ? { ...option, dataZoom: next.dataZoom!.map((z, i) => ({ ...z, startValue: undefined, endValue: undefined, start: before[i].start, end: before[i].end })) } : option, { notMerge: true });
  }, [option]);

  return <div ref={el} role="img" aria-label={label} data-grids={grids} className={`w-full min-w-0 ${onPick ? 'cursor-crosshair' : ''} ${className}`} style={{ height }} />;
}
