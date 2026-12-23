import type { Map as GlMap } from 'maplibre-gl';
import { Columns2, FileDown, ImageDown, PenLine, Trash2 } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { EChart, type Option } from '@/charts/EChart';
import { base, refLine, TEAL, timeAxis, tipHead, tipRow, tooltip, valueAxis } from '@/charts/theme';
import { ClassShares, LayerStats, nearestDate, useCsv } from '@/components/common';
import { DateSlider, LayerSelect, OpacitySlider, useDateLabel } from '@/components/controls';
import { StatsTable } from '@/components/StatsTable';
import { CsvButton, Field, KeyValue, Panel, Unavailable } from '@/components/ui';
import { useAsync, useData, useDate, useGrid, useLayer } from '@/hooks/data';
import { useApp } from '@/hooks/store';
import { useTx } from '@/i18n';
import { exportMapPng } from '@/maps/exportPng';
import { LazyMap } from '@/maps/LazyMap';
import { Legend } from '@/maps/Legend';
import type { CameraLink } from '@/maps/MapView';
import { digitsOf, displayValue } from '@/maps/value';
import type { Layer } from '@/types/data';
import { day, isoDay, num } from '@/utils/format';
import { cellAt, cellCentre, cellsInPolygon, pixelAreaHa } from '@/utils/raster';
import { describe } from '@/utils/stats';

const VECTOR = { streams: 'streams', sites: 'sites', photos: 'photos', survey: 'survey' } as const;

export default function MapExplorer() {
  const tx = useTx(), d = useData(), date = useDate(), label = useDateLabel();
  const { layer: layerId, set, overlays, toggleOverlay } = useApp();
  const layer = useLayer(layerId), map = useRef<GlMap | null>(null);
  const [compare, setCompare] = useState(false);
  const [before, setBefore] = useState<string | null>(null);
  const [beforeLayer, setBeforeLayer] = useState<string | null>(null);
  const [cut, setCut] = useState(50);
  const [link, setLink] = useState<CameraLink | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const left = before ?? d.manifest.conditions.PRE ?? date;

  // Load the neighbouring dates ahead, so stepping and playback do not wait for the network.
  useEffect(() => {
    if (layer.temporal !== 'dated') return;
    const at = d.manifest.dates.findIndex((x) => x.date === date), near = [at + 1, at - 1, at + 2].map((i) => d.manifest.dates[i]?.date).filter((x) => x && d.rasters.available(layer.id, x));
    const t = setTimeout(() => near.forEach((x) => { d.rasters.grid(layer.id, x).catch(() => undefined); }), 150);
    return () => clearTimeout(t);
  }, [d, layer, date]);

  const toggleCompare = async () => {
    if (!link) { const { CameraLink: Link } = await import('@/maps/MapView'); setLink(new Link()); }
    setCompare(!compare);
  };
  const drag = (x: number) => { const r = box.current!.getBoundingClientRect(); setCut(Math.min(98, Math.max(2, (100 * (x - r.left)) / r.width))); };
  const usable = (l: Layer) => l.kind === 'vector' || d.rasters.available(l.id, date) || d.rasters.available(l.id, 'static') || !!l.asset?.images?.[l.temporal === 'static' ? 'static' : date];
  const tif = layer.asset?.geotiff?.[layer.temporal === 'static' ? 'static' : date] ?? (/\.tiff?$/i.test(layer.asset?.files[layer.temporal === 'static' ? 'static' : date] ?? '') ? layer.asset!.files[layer.temporal === 'static' ? 'static' : date] : undefined);

  return (
    <>
      <h1 className="sr-only">{tx('Map Explorer', '지도 탐색')}</h1>
      <div className="grid gap-3 lg:grid-cols-[13.5rem_minmax(0,1fr)] xl:grid-cols-[13.5rem_minmax(0,1fr)_19rem]">
        <Panel title={tx('Layers', '레이어')} flush className="max-lg:order-2">
          <div className="max-h-[24rem] overflow-y-auto pb-2 lg:max-h-[42rem]" data-testid="layer-tree">
            {d.manifest.groups.map((g) => {
              const items = d.manifest.layers.filter((l) => l.group === g.id);
              return items.length > 0 && (
                <details key={g.id} open>
                  <summary className="bg-sunken px-3 py-1 text-[12.5px] font-medium text-muted">{tx(g.title)}</summary>
                  <ul>
                    {items.map((l) => {
                      const ok = usable(l);
                      return (
                        <li key={l.id}>
                          <label className={`flex items-center gap-2 px-3 py-[3px] text-[13px] hover:bg-sunken max-md:py-2 ${ok ? '' : 'text-muted'}`} title={ok ? undefined : (l.unavailableReason ?? tx('Data unavailable', '자료 없음'))}>
                            {l.kind === 'vector'
                              ? <input type="checkbox" checked={overlays[VECTOR[l.vector!]]} onChange={() => toggleOverlay(VECTOR[l.vector!])} />
                              : <input type="radio" name="layer" checked={l.id === layer.id} onChange={() => set({ layer: l.id })} />}
                            <span className="min-w-0">{tx(l.title)}</span>{!ok && <span className="ml-auto shrink-0 text-[11.5px]">{tx('none', '없음')}</span>}
                          </label>
                        </li>
                      );
                    })}
                  </ul>
                </details>
              );
            })}
          </div>
        </Panel>

        <Panel flush className="max-lg:order-1" title={`${tx(layer.title)}${layer.temporal === 'static' ? '' : ` · ${label(date)}`}`}
          actions={<>
            <button type="button" className="btn" aria-pressed={compare} onClick={() => void toggleCompare()} data-testid="compare"><Columns2 size={14} />{compare ? tx('Single map', '단일 지도') : tx('Compare', '비교')}</button>
            <button type="button" className="btn" onClick={() => { if (map.current) void exportMapPng(map.current, d, layer, date, tx); }} data-testid="png"><ImageDown size={14} />PNG</button>
            {tif && <a className="btn" href={d.base + tif} download><FileDown size={14} />GeoTIFF</a>}
          </>}>
          <div className="flex h-full flex-col">
            {compare && (
              <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-line px-3 py-2">
                <Field label={tx('Left', '왼쪽')}>
                  <select className="control num" value={left} onChange={(e) => setBefore(e.target.value)} data-testid="before-date">{d.manifest.dates.map((x) => <option key={x.date} value={x.date}>{label(x.date)}</option>)}</select>
                </Field>
                <LayerSelect value={beforeLayer ?? layer.id} onChange={setBeforeLayer} />
                <span className="text-muted">{tx('Right', '오른쪽')}: <span className="text-ink">{tx(layer.title)} {label(date)}</span></span>
              </div>
            )}
            <div ref={box} className="relative h-[27rem] grow lg:h-[36rem]">
              <LazyMap key={compare ? 'b' : 'a'} layerId={layer.id} date={date} className="h-full" link={compare ? link! : undefined} onReady={(m) => { map.current = m; }} />
              {compare && (
                <>
                  <div className="pointer-events-none absolute inset-0" style={{ clipPath: `inset(0 ${100 - cut}% 0 0)` }}>
                    <LazyMap layerId={beforeLayer ?? layer.id} date={left} className="pointer-events-auto h-full" link={link!} controls={false} />
                  </div>
                  <div role="slider" tabIndex={0} aria-label={tx('Swipe position', '비교 경계 위치')} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(cut)} data-testid="swipe"
                    className="absolute inset-y-0 z-10 flex w-9 -translate-x-1/2 cursor-ew-resize touch-none items-center justify-center" style={{ left: `${cut}%` }}
                    onPointerDown={(e) => e.currentTarget.setPointerCapture(e.pointerId)} onPointerMove={(e) => { if (e.buttons) drag(e.clientX); }}
                    onKeyDown={(e) => { const k = e.key === 'ArrowLeft' ? -2 : e.key === 'ArrowRight' ? 2 : 0; if (k) { e.preventDefault(); setCut((c) => Math.min(98, Math.max(2, c + k))); } }}>
                    <span className="absolute inset-y-0 w-0.5 bg-navy" /><span className="relative rounded-sm border border-navy bg-panel px-0.5 py-1.5 text-navy"><Columns2 size={14} /></span>
                  </div>
                </>
              )}
            </div>
            <div className="border-t border-line px-3 py-2"><DateSlider /></div>
          </div>
        </Panel>

        <div className="flex min-w-0 flex-col gap-3 max-xl:lg:col-span-2 max-lg:order-3 xl:max-h-[46rem] xl:overflow-y-auto">
          <Panel title={tx('Legend', '범례')}><Legend layer={layer} /><div className="mt-3"><OpacitySlider /></div></Panel>
          <PixelPanel layer={layer} date={date} />
          <PolygonPanel layer={layer} date={date} />
          <Panel title={tx('Basin statistics', '유역 통계')}><LayerStats id={layer.id} date={date} /></Panel>
        </div>
      </div>
    </>
  );
}

const PROFILE = ['ndvi', 'ndmi', 'nbr', 'ndvi_anomaly', 'dnbr_corrected', 'burn_severity', 'c_factor', 'rusle_a', 'dem', 'slope', 'aspect', 'forest_type'];

function PixelPanel({ layer, date }: { layer: Layer; date: string }) {
  const tx = useTx(), d = useData(), { pixel, set } = useApp(), grid = d.manifest.grid;
  const cell = pixel && grid ? cellAt(grid, pixel[0], pixel[1]) : null;
  const values = useAsync(cell ? `${d.mode}|${date}|${cell.index}` : null, async () => {
    const ids = PROFILE.filter((id) => d.rasters.available(id, date));
    const g = await Promise.all(ids.map((id) => d.rasters.grid(id, date)));
    return ids.map((id, i) => [id, g[i][cell!.index]] as const);
  });
  const numeric = layer.kind === 'continuous' && layer.temporal === 'dated';
  const series = useAsync(cell && numeric ? `${d.mode}|${layer.id}|${cell.index}` : null, async () => {
    const dates = d.manifest.dates.filter((x) => d.rasters.available(layer.id, x.date)).map((x) => x.date);
    const g = await Promise.all(dates.map((x) => d.rasters.grid(layer.id, x)));
    return dates.map((x, i): [number, number | null] => [day(x), Number.isNaN(g[i][cell!.index]) ? null : g[i][cell!.index]]);
  });
  const option = useMemo<Option>(() => ({
    ...base, grid: { left: 46, right: 10, top: 24, bottom: 22 }, xAxis: timeAxis(), yAxis: valueAxis(layer.unit ?? '', { splitNumber: 3 }),
    tooltip: { ...tooltip, trigger: 'axis', formatter: (p: { value: [number, number] }[]) => tipHead(isoDay(p[0].value[0])) + tipRow(TEAL, tx(layer.title), num(p[0].value[1], digitsOf(layer))) },
    series: [{ type: 'line', data: series.data, color: TEAL, symbolSize: 5, lineStyle: { width: 2 }, markLine: { silent: true, symbol: 'none', data: [refLine(day(date), '')] } }],
  }), [series.data, layer, date, tx]);
  const at = cell && grid ? cellCentre(grid, cell.index) : null;
  return (
    <Panel title={tx('Pixel', '픽셀 조회')}>
      {!at ? <p className="text-muted">{tx('Click the map to read the values of a 20 m cell.', '지도를 클릭하면 20 m 격자의 값을 조회합니다.')}</p> : (
        <div data-testid="pixel-values">
          <p className="num mb-1 text-[12px] text-muted">E {num(at.easting, 0)} N {num(at.northing, 0)}<br />{num(at.lat, 5)}°N {num(at.lon, 5)}°E</p>
          {values.data && <KeyValue rows={values.data.map(([id, v]) => { const l = d.manifest.layers.find((x) => x.id === id)!; return [tx(l.title), displayValue(l, v, tx)]; })} />}
          {series.data && <EChart className="mt-2" option={option} height={130} label={tx('Time series of the selected pixel', '선택 픽셀의 시계열')} onPick={(x) => { const n = nearestDate(d.manifest.dates, x); if (n) set({ date: n }); }} />}
        </div>
      )}
    </Panel>
  );
}

function PolygonPanel({ layer, date }: { layer: Layer; date: string }) {
  const tx = useTx(), d = useData(), csv = useCsv(), { polygon, drawing, set } = useApp(), grid = d.manifest.grid;
  const g = useGrid(layer.kind === 'rgb' || layer.kind === 'vector' ? null : layer.id, date);
  const mask = useMemo(() => (grid && polygon.length > 2 && !drawing ? cellsInPolygon(grid, polygon) : undefined), [grid, polygon, drawing]);
  const stats = useMemo(() => (g.data && mask ? describe(g.data, (i) => !!mask[i]) : null), [g.data, mask]);
  const save = () => {
    const rows: (string | number)[][] = [];
    g.data!.forEach((v, i) => {
      if (Number.isNaN(v) || (mask && !mask[i])) return;
      const c = cellCentre(grid!, i);
      rows.push([Math.floor(i / grid!.width), i % grid!.width, c.easting, c.northing, +c.lon.toFixed(6), +c.lat.toFixed(6), +v.toPrecision(7)]);
    });
    const at = layer.temporal === 'static' ? '' : `_${date}`;
    csv(`${layer.id}${at}_${mask ? 'polygon' : 'basin'}`, ['row', 'col', 'easting', 'northing', 'lon', 'lat', layer.id], rows, [`${layer.title.en}${at ? ` ${date}` : ''}, unit: ${layer.unit ?? 'class'}`, 'Cell centres, EPSG:32652, 20 m. NoData cells are omitted.']);
  };
  return (
    <Panel title={tx('Polygon statistics', '폴리곤 통계')} actions={<CsvButton onClick={save} disabled={!g.data} label={mask ? tx('Polygon CSV', '폴리곤 CSV') : tx('Basin CSV', '유역 CSV')} />}>
      <div className="mb-2 flex flex-wrap gap-1.5">
        <button type="button" className="btn" aria-pressed={drawing} disabled={!grid} data-testid="draw" onClick={() => set(drawing ? { drawing: false, polygon: polygon.length > 2 ? polygon : [] } : { drawing: true, polygon: [] })}><PenLine size={14} />{drawing ? tx('Finish', '완료') : tx('Draw polygon', '폴리곤 그리기')}</button>
        {polygon.length > 0 && <button type="button" className="btn" onClick={() => set({ polygon: [], drawing: false })}><Trash2 size={14} />{tx('Clear', '지우기')}</button>}
      </div>
      {drawing ? <p className="text-muted">{tx('Click at least three corners on the map, then press Finish or double-click.', '지도에서 꼭짓점을 3개 이상 클릭한 뒤 완료를 누르거나 더블클릭하세요.')}</p>
        : mask && layer.kind === 'categorical' ? <ClassShares id={layer.id} date={date} mask={mask} />
          : stats ? <div data-testid="polygon-stats"><StatsTable s={stats} layer={layer} areaHa={stats.n * pixelAreaHa(grid!)} /></div>
            : mask ? <Unavailable reason={tx('No valid pixels inside this polygon.', '폴리곤 안에 유효 픽셀이 없습니다.')} /> : <p className="text-muted">{tx('No polygon drawn.', '그린 폴리곤이 없습니다.')}</p>}
    </Panel>
  );
}
