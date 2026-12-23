import type { Map as GlMap } from 'maplibre-gl';
import { Columns2, FileDown, ImageDown, PenLine, Trash2 } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { EChart, type Option } from '@/charts/EChart';
import { base, refLine, TEAL, timeAxis, tipHead, tipRow, tooltip, valueAxis } from '@/charts/theme';
import { LayerInfo, QualityBadge, RoleBadge, useListedLayers, useMethodOf, useMethods } from '@/components/contract';
import { ClassShares, LayerStats, nearestDate, useCsv, withGaps } from '@/components/common';
import { DateSlider, LayerSelect, OpacitySlider, useDateLabel } from '@/components/controls';
import { StatsTable } from '@/components/StatsTable';
import { CsvButton, Field, KeyValue, Panel, Unavailable } from '@/components/ui';
import { useAsync, useData, useDate, useGrid, useLayer } from '@/hooks/data';
import { useApp } from '@/hooks/store';
import { useTx } from '@/i18n';
import { exportMapPng } from '@/maps/exportPng';
import { LazyMap } from '@/maps/LazyMap';
import { Legend } from '@/maps/Legend';
import { Swipe } from '@/maps/Swipe';
import { digitsOf, displayValue } from '@/maps/value';
import type { Layer } from '@/types/data';
import { day, isoDay, num } from '@/utils/format';
import { assetKey, cellAt, cellCentre, cellsInPolygon, pixelAreaHa } from '@/utils/raster';
import { describe } from '@/utils/stats';

const VECTOR = { streams: 'streams', sites: 'sites', photos: 'photos', survey: 'survey' } as const;

export default function MapExplorer() {
  const tx = useTx(), d = useData(), date = useDate(), label = useDateLabel();
  const { layer: layerId, set, overlays, toggleOverlay } = useApp();
  const layer = useLayer(layerId), map = useRef<GlMap | null>(null);
  const [compare, setCompare] = useState(false);
  const [before, setBefore] = useState<string | null>(null);
  const [beforeLayer, setBeforeLayer] = useState<string | null>(null);
  const left = before ?? d.manifest.conditions.PRE ?? date;

  // Load the neighbouring dates ahead, so stepping and playback do not wait for the network.
  useEffect(() => {
    if (layer.temporal !== 'dated') return;
    const at = d.manifest.dates.findIndex((x) => x.date === date), near = [at + 1, at - 1, at + 2].map((i) => d.manifest.dates[i]?.date).filter((x) => x && d.rasters.available(layer.id, x));
    const c = new AbortController(), t = setTimeout(() => near.forEach((x) => { d.rasters.grid(layer.id, x, c.signal).catch(() => undefined); }), 150);
    return () => { clearTimeout(t); c.abort(); };
  }, [d, layer, date]);

  const usable = (l: Layer) => l.kind === 'vector' || d.rasters.available(l.id, date) || d.rasters.available(l.id, 'static') || !!l.asset?.images?.[assetKey(l, date)];
  const key = assetKey(layer, date), file = layer.asset?.files[key] ?? '', tif = layer.asset?.geotiff?.[key] ?? (/\.tiff?$/i.test(file) ? file : undefined);
  const method = useMethodOf(layer), entry = layer.entries?.[key], listed = useListedLayers(), versions = useMethods().filter((m) => m.id !== layer.method);
  // The same quantity calculated with another set of coefficients, preferably with the same kind of R.
  const twins = layer.method ? d.manifest.layers.filter((l) => l.group !== 'internal' && l.temporal === 'dated' && l.method && l.method !== layer.method && (l.variable === 'C') === (layer.variable === 'C')).sort((a, b) => +(b.rSource === layer.rSource) - +(a.rSource === layer.rSource)) : [];
  const compareVersion = (id: string) => { const l = twins.find((x) => x.method === id)!; setBeforeLayer(l.id); setBefore(l.entries?.[date] ? date : (d.manifest.dates.find((x) => l.entries?.[x.date])?.date ?? date)); setCompare(true); };

  return (
    <>
      <h1 className="sr-only">{tx('Map Explorer', '지도 탐색')}</h1>
      <div className="grid gap-3 lg:grid-cols-[13.5rem_minmax(0,1fr)] xl:grid-cols-[13.5rem_minmax(0,1fr)_19rem]">
        <Panel title={tx('Layers', '레이어')} flush className="max-lg:order-2">
          <div className="max-h-[24rem] overflow-y-auto pb-2 lg:max-h-[42rem]" data-testid="layer-tree">
            {d.manifest.groups.map((g) => {
              const items = listed.filter((l) => l.group === g.id);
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
            <button type="button" className="btn" aria-pressed={compare} onClick={() => setCompare(!compare)} data-testid="compare"><Columns2 size={14} />{compare ? tx('Single map', '단일 지도') : tx('Compare', '비교')}</button>
            <button type="button" className="btn" onClick={() => { if (map.current) void exportMapPng(map.current, d, layer, date, tx); }} data-testid="png"><ImageDown size={14} />PNG</button>
            {tif && <a className="btn" href={d.base + tif} download><FileDown size={14} />GeoTIFF</a>}
          </>}>
          <div className="flex h-full flex-col">
            {(method || (entry && entry.quality !== 'validated')) && (
              <div className="flex flex-wrap items-center gap-2 border-b border-line bg-sunken px-3 py-1.5 text-[12.5px]" data-testid="layer-status">
                {entry && <QualityBadge status={entry.quality} />}{method && <RoleBadge role={method.role} />}
                {method && <span className="text-muted">{tx('Model estimate, not a measurement.', '모델 추정치이며 관측값이 아닙니다.')}</span>}
                {versions.filter((v) => twins.some((t) => t.method === v.id)).map((v) => <button key={v.id} type="button" className="btn" onClick={() => compareVersion(v.id)} data-testid="compare-version"><Columns2 size={14} />{tx(`Compare with ${v.label}`, `${v.label}와 비교`)}</button>)}
              </div>
            )}
            {compare && (
              <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-line px-3 py-2">
                <Field label={tx('Left', '왼쪽')}>
                  <select className="control num" value={left} onChange={(e) => setBefore(e.target.value)} data-testid="before-date">{d.manifest.dates.map((x) => <option key={x.date} value={x.date}>{label(x.date)}</option>)}</select>
                </Field>
                <LayerSelect all value={beforeLayer ?? layer.id} onChange={setBeforeLayer} />
                <span className="text-muted">{tx('Right', '오른쪽')}: <span className="text-ink">{tx(layer.title)} {label(date)}</span></span>
              </div>
            )}
            {compare
              ? <Swipe className="h-[27rem] grow lg:h-[36rem]" left={{ layerId: beforeLayer ?? layer.id, date: left }} right={{ layerId: layer.id, date }} onReady={(m) => { map.current = m; }} />
              : <LazyMap layerId={layer.id} date={date} className="h-[27rem] grow lg:h-[36rem]" onReady={(m) => { map.current = m; }} />}
            <div className="border-t border-line px-3 py-2"><DateSlider /></div>
          </div>
        </Panel>

        <div className="flex min-w-0 flex-col gap-3 max-xl:lg:col-span-2 max-lg:order-3 xl:max-h-[46rem] xl:overflow-y-auto">
          <Panel title={tx('Legend', '범례')}><Legend layer={layer} /><div className="mt-3"><OpacitySlider /></div></Panel>
          {layer.entries && <Panel title={tx('Layer details', '레이어 정보')}><LayerInfo layer={layer} date={date} /></Panel>}
          <PixelPanel key={layer.id} layer={layer} date={date} />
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
  const values = useAsync(cell ? `${d.key}|${date}|${cell.index}|${layer.id}` : null, async (signal) => {
    const ids = [...new Set([...(layer.kind === 'rgb' || layer.kind === 'vector' ? [] : [layer.id]), ...PROFILE])].filter((id) => d.rasters.available(id, date));
    const g = await Promise.all(ids.map((id) => d.rasters.grid(id, date, signal)));
    const mask = d.rasters.available('basin_mask', 'static') ? (await d.rasters.grid('basin_mask', 'static', signal))[cell!.index] : 1;
    return { rows: ids.map((id, i) => [id, g[i][cell!.index]] as const), inside: mask === 1 };
  });
  const numeric = layer.kind === 'continuous' && layer.temporal === 'dated';
  const dates = useMemo(() => (numeric ? d.manifest.dates.filter((x) => d.rasters.available(layer.id, x.date)).map((x) => x.date) : []), [d, layer, numeric]);
  // Every date of a package is a separate file, so a long series is only read when asked for.
  const [wanted, setWanted] = useState(false), many = !!layer.entries && dates.length > 12, [done, setDone] = useState(0);
  const series = useAsync(cell && numeric && (!many || wanted) ? `${d.key}|${layer.id}|${cell.index}` : null, async (signal) => {
    const v = await d.rasters.sample(layer.id, dates, cell!.index, signal, setDone);
    return withGaps(dates.map((x, i): [number, number | null] => [day(x), Number.isNaN(v[i]) ? null : v[i]]));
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
          <p className="num mb-1 text-[12px] text-muted">E {num(at.easting, 0)} N {num(at.northing, 0)}<br />{num(at.lat, 5)}°N {num(at.lon, 5)}°E{d.contract && <><br />{tx('Row', '행')} {cell!.row}, {tx('column', '열')} {cell!.col}{values.data && !values.data.inside && <span className="text-ink"> · {tx('outside the basin', '유역 외부')}</span>}</>}</p>
          {layer.kind === 'rgb' && <p className="mb-1 text-[12.5px] text-muted">{tx('The shown layer is a picture without values. These are the values of other layers.', '표시 중인 레이어는 값이 없는 영상입니다. 아래는 다른 레이어의 값입니다.')}</p>}
          {values.error && <p role="alert">{values.error}</p>}
          {values.data && <KeyValue rows={values.data.rows.map(([id, v]) => { const l = d.manifest.layers.find((x) => x.id === id)!; return [tx(l.title), displayValue(l, v, tx)]; })} />}
          {many && !wanted && <button type="button" className="btn mt-2" onClick={() => { setDone(0); setWanted(true); }} data-testid="pixel-series">{tx(`Read the time series (${dates.length} files)`, `시계열 조회 (${dates.length}개 파일)`)}</button>}
          {series.loading && <p className="num mt-2 text-muted">{done} / {dates.length}</p>}
          {series.data && <EChart className="mt-2" option={option} height={130} label={tx('Time series of the selected pixel', '선택 픽셀의 시계열')} onPick={(x) => { const n = nearestDate(d.manifest.dates, x); if (n) set({ date: n }); }} />}
        </div>
      )}
    </Panel>
  );
}

function PolygonPanel({ layer, date }: { layer: Layer; date: string }) {
  const tx = useTx(), d = useData(), csv = useCsv(), { polygon, drawing, set } = useApp(), grid = d.manifest.grid;
  const picture = layer.kind === 'rgb' || layer.kind === 'vector', g = useGrid(picture ? null : layer.id, date, true);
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
    csv(`${layer.id}${at}_${mask ? 'polygon' : 'basin'}`, ['row', 'col', 'easting', 'northing', 'lon', 'lat', layer.id], rows, [`${layer.title.en}${at ? ` ${date}` : ''}, unit: ${layer.unit ?? 'class'}`, 'Cell centres, EPSG:32652, 20 m. NoData cells and cells outside the basin are omitted.']);
  };
  return (
    <Panel title={tx('Polygon statistics', '폴리곤 통계')} actions={<CsvButton onClick={save} disabled={!g.data} label={mask ? tx('Polygon CSV', '폴리곤 CSV') : tx('Basin CSV', '유역 CSV')} />}>
      <div className="mb-2 flex flex-wrap gap-1.5">
        <button type="button" className="btn" aria-pressed={drawing} disabled={!grid || picture} data-testid="draw" onClick={() => set(drawing ? { drawing: false, polygon: polygon.length > 2 ? polygon : [] } : { drawing: true, polygon: [] })}><PenLine size={14} />{drawing ? tx('Finish', '완료') : tx('Draw polygon', '폴리곤 그리기')}</button>
        {polygon.length > 0 && <button type="button" className="btn" onClick={() => set({ polygon: [], drawing: false })}><Trash2 size={14} />{tx('Clear', '지우기')}</button>}
      </div>
      {picture ? <p className="text-muted">{tx('This layer is a picture without values.', '값이 없는 영상 레이어입니다.')}</p> : drawing ? <p className="text-muted">{tx('Click at least three corners on the map, then press Finish or double-click.', '지도에서 꼭짓점을 3개 이상 클릭한 뒤 완료를 누르거나 더블클릭하세요.')}</p>
        : mask && layer.kind === 'categorical' ? <ClassShares id={layer.id} date={date} mask={mask} />
          : stats ? <div data-testid="polygon-stats"><StatsTable s={stats} layer={layer} areaHa={stats.n * pixelAreaHa(grid!)} /></div>
            : mask ? <Unavailable reason={tx('No valid basin pixels inside this polygon.', '폴리곤 안에 유역 내 유효 픽셀이 없습니다.')} /> : <p className="text-muted">{tx('No polygon drawn.', '그린 폴리곤이 없습니다.')}</p>}
    </Panel>
  );
}
