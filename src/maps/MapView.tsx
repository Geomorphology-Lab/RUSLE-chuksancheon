import 'maplibre-gl/dist/maplibre-gl.css';
import * as maplibregl from 'maplibre-gl';
import type { GeoJSONSource, ImageSource, Map as GlMap, StyleSpecification } from 'maplibre-gl';
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url';
import { LocateFixed, Minus, Plus } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { NearestDate } from '@/components/contract';
import { useData, useGrid, useLayer } from '@/hooks/data';
import { useSites } from '@/hooks/sites';
import { useApp } from '@/hooks/store';
import { useTx } from '@/i18n';
import type { Dataset } from '@/services/data';
import { num } from '@/utils/format';
import { paint } from '@/utils/palette';
import { assetKey, cellAt } from '@/utils/raster';
import { lonLatToUtm } from '@/utils/utm';
import { displayValue } from './value';

maplibregl.setWorkerUrl(workerUrl);

const EMPTY: GeoJSON.FeatureCollection = { type: 'FeatureCollection', features: [] };
const BLANK = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
const YEONGDEOK: [number, number] = [129.4, 36.5];

const STYLE: StyleSpecification = {
  version: 8,
  sources: {
    osm: { type: 'raster', tiles: ['https://tile.openstreetmap.org/{z}/{x}/{y}.png'], tileSize: 256, maxzoom: 19, attribution: '© OpenStreetMap contributors' },
    graticule: { type: 'geojson', data: EMPTY }, boundary: { type: 'geojson', data: EMPTY }, streams: { type: 'geojson', data: EMPTY },
    sites: { type: 'geojson', data: EMPTY }, draw: { type: 'geojson', data: EMPTY }, pixel: { type: 'geojson', data: EMPTY },
  },
  layers: [
    { id: 'bg', type: 'background', paint: { 'background-color': '#eef1f2' } },
    { id: 'osm', type: 'raster', source: 'osm', layout: { visibility: 'none' }, paint: { 'raster-saturation': -0.7, 'raster-opacity': 0.75 } },
    { id: 'graticule', type: 'line', source: 'graticule', paint: { 'line-color': '#c6d0d6', 'line-width': 0.7 } },
    { id: 'streams-area', type: 'fill', source: 'streams', filter: ['==', ['geometry-type'], 'Polygon'], paint: { 'fill-color': '#1257a0', 'fill-opacity': 0.35 } },
    { id: 'streams', type: 'line', source: 'streams', paint: { 'line-color': '#1257a0', 'line-width': ['+', 0.5, ['*', 0.6, ['coalesce', ['get', 'order'], 1]]] } },
    { id: 'boundary', type: 'line', source: 'boundary', paint: { 'line-color': '#14283b', 'line-width': 1.6 } },
    { id: 'draw-fill', type: 'fill', source: 'draw', filter: ['==', ['geometry-type'], 'Polygon'], paint: { 'fill-color': '#e0007a', 'fill-opacity': 0.12 } },
    { id: 'draw-line', type: 'line', source: 'draw', paint: { 'line-color': '#c4006b', 'line-width': 2 } },
    { id: 'draw-pts', type: 'circle', source: 'draw', filter: ['==', ['geometry-type'], 'Point'], paint: { 'circle-radius': 4, 'circle-color': '#fff', 'circle-stroke-color': '#c4006b', 'circle-stroke-width': 2 } },
    { id: 'approx', type: 'circle', source: 'sites', filter: ['get', 'approx'], paint: { 'circle-radius': 14, 'circle-color': '#12324d', 'circle-opacity': 0.15, 'circle-stroke-color': '#12324d', 'circle-stroke-width': 1 } },
    { id: 'sites-ring', type: 'circle', source: 'sites', filter: ['!=', ['get', 'mark'], ''], paint: { 'circle-radius': 9, 'circle-color': '#fff', 'circle-opacity': 0, 'circle-stroke-color': ['match', ['get', 'mark'], 'photos', '#6a4ce2', '#0b7476'], 'circle-stroke-width': 2 } },
    { id: 'sites', type: 'circle', source: 'sites', filter: ['all', ['!', ['get', 'approx']], ['get', 'dot']], paint: { 'circle-radius': ['case', ['get', 'selected'], 6, 4.5], 'circle-color': ['case', ['get', 'selected'], '#f2c230', '#fff'], 'circle-stroke-color': '#14283b', 'circle-stroke-width': 1.6 } },
    { id: 'pixel', type: 'line', source: 'pixel', paint: { 'line-color': '#e0007a', 'line-width': 2 } },
  ],
};

function graticule([w, s, e, n]: number[], step: number): GeoJSON.FeatureCollection {
  const line = (a: [number, number], b: [number, number]) => ({ type: 'Feature' as const, properties: {}, geometry: { type: 'LineString' as const, coordinates: [a, b] } });
  const features = [];
  for (let x = Math.floor(w / step) * step; x <= e; x += step) features.push(line([x, s], [x, n]));
  for (let y = Math.floor(s / step) * step; y <= n; y += step) features.push(line([w, y], [e, y]));
  return { type: 'FeatureCollection', features };
}

/** Extent of the basin, or of the grid when there is no boundary. */
function gridBounds(d: Dataset): [number, number, number, number] | null {
  const rings = (d.boundary?.features ?? []).flatMap((f) => (f.geometry.type === 'Polygon' ? f.geometry.coordinates : f.geometry.type === 'MultiPolygon' ? f.geometry.coordinates.flat() : [])).flat();
  if (rings.length) { const b: [number, number, number, number] = [Infinity, Infinity, -Infinity, -Infinity]; for (const [x, y] of rings) { b[0] = Math.min(b[0], x); b[1] = Math.min(b[1], y); b[2] = Math.max(b[2], x); b[3] = Math.max(b[3], y); } return b; }
  const c = d.manifest.grid?.corners;
  return c ? [Math.min(c[0][0], c[3][0]), Math.min(c[2][1], c[3][1]), Math.max(c[1][0], c[2][0]), Math.max(c[0][1], c[1][1])] : null;
}

/** Two maps that share one camera. */
export class CameraLink {
  private maps = new Set<GlMap>();
  private busy = false;
  join(map: GlMap): () => void {
    const first = [...this.maps][0];
    if (first) map.jumpTo({ center: first.getCenter(), zoom: first.getZoom() });
    this.maps.add(map);
    const move = () => {
      if (this.busy) return;
      this.busy = true;
      for (const m of this.maps) if (m !== map) m.jumpTo({ center: map.getCenter(), zoom: map.getZoom() });
      this.busy = false;
    };
    map.on('move', move);
    return () => { map.off('move', move); this.maps.delete(map); };
  }
}

export interface MapViewProps {
  layerId: string;
  date: string;
  className?: string;
  fit?: 'basin' | 'sites';
  link?: CameraLink;
  onReady?: (map: GlMap | null) => void;
  controls?: boolean;
  interactive?: boolean;
  /** Values drawn instead of the layer's own, on the layer's colour scale (R × C scenarios). */
  values?: Float32Array;
}

export default function MapView({ layerId, date, className = '', fit = 'basin', link, onReady, controls = true, interactive = true, values }: MapViewProps) {
  const tx = useTx();
  const data = useData();
  const layer = useLayer(layerId);
  const { opacity, overlays, pixel, polygon, drawing, filters } = useApp(), { picked, toggle } = useSites();
  const chosen = picked.join(), selected = useMemo(() => chosen.split(','), [chosen]);
  const box = useRef<HTMLDivElement>(null);
  const [map, setMap] = useState<GlMap | null>(null);
  const [failed, setFailed] = useState(false);
  const [cursor, setCursor] = useState<[number, number] | null>(null);
  const isRaster = layer.kind !== 'vector';
  const available = isRaster && !!values || isRaster && data.rasters.available(layer.id, date);
  const key = assetKey(layer, date), shown = available || !!layer.asset?.images?.[key];
  const rgb = layer.kind === 'rgb';
  const own = useGrid(isRaster && !rgb && !values ? layer.id : null, date);
  const grid = useMemo(() => (values ? { data: values, error: undefined } : { data: own.data, error: own.error }), [values, own.data, own.error]);
  const filter = filters[layer.id];
  // Packages bring display images. A legend filter needs the numeric values, so it paints them instead.
  const ready = values ? undefined : layer.asset?.images?.[key];
  const native = rgb && layer.asset?.dtype === 'image' ? layer.asset.files[key] : undefined;
  const picture = available || ready ? (ready && (!filter || !grid.data) ? ready.file : native) : undefined;
  const spec = data.manifest.grid;

  // A layer that is no longer shown gives its memory back; the date on screen stays cached.
  useEffect(() => () => data.rasters.release(layer.id, key), [data.rasters, layer.id, key]);

  // Callbacks read by the map's long-lived listeners.
  const live = useRef({ drawing, interactive, onReady, toggle });
  useEffect(() => { live.current = { drawing, interactive, onReady, toggle }; });

  useEffect(() => {
    let m: GlMap;
    try {
      m = new maplibregl.Map({
        container: box.current!, style: STYLE, center: YEONGDEOK, zoom: 11, maxZoom: 18, minZoom: 7, attributionControl: { compact: true },
        dragRotate: false, pitchWithRotate: false, touchPitch: false, canvasContextAttributes: { preserveDrawingBuffer: true }, fadeDuration: 0,
      });
    } catch {
      queueMicrotask(() => setFailed(true)); // no WebGL
      return;
    }
    m.touchZoomRotate.disableRotation();
    m.addControl(new maplibregl.ScaleControl({ maxWidth: 110 }), 'bottom-left');
    m.on('load', () => { setMap(m); live.current.onReady?.(m); });
    m.on('mousemove', (e) => setCursor([e.lngLat.lng, e.lngLat.lat]));
    m.on('mouseout', () => setCursor(null));
    m.on('click', (e) => {
      if (!live.current.interactive) return;
      const s = useApp.getState();
      if (s.drawing) { s.set({ polygon: [...s.polygon, [e.lngLat.lng, e.lngLat.lat]] }); return; }
      const hit = m.getLayer('sites') ? m.queryRenderedFeatures([[e.point.x - 5, e.point.y - 5], [e.point.x + 5, e.point.y + 5]], { layers: ['sites'] })[0] : undefined;
      if (hit) live.current.toggle(String(hit.properties.id)); else s.set({ pixel: [e.lngLat.lng, e.lngLat.lat] });
    });
    m.on('dblclick', (e) => {
      const s = useApp.getState();
      if (!s.drawing || !live.current.interactive) return;
      e.preventDefault();
      // The second click of the double-click repeated the last vertex.
      const pts = s.polygon.slice(0, -1);
      s.set(pts.length >= 3 ? { polygon: pts, drawing: false } : { polygon: pts });
    });
    return () => { live.current.onReady?.(null); m.remove(); setMap(null); };
  }, []);

  useEffect(() => (map && link ? link.join(map) : undefined), [map, link]);

  useEffect(() => { if (map) map.getCanvas().style.cursor = drawing && interactive ? 'crosshair' : ''; }, [map, drawing, interactive]);

  useEffect(() => {
    if (!map) return;
    const b = gridBounds(data);
    (map.getSource('graticule') as GeoJSONSource).setData(b ? graticule([b[0] - 0.4, b[1] - 0.4, b[2] + 0.4, b[3] + 0.4], 0.01) : graticule([128.9, 36, 129.9, 37], 0.05));
    (map.getSource('boundary') as GeoJSONSource).setData(data.boundary ?? EMPTY);
    (map.getSource('streams') as GeoJSONSource).setData(data.streams ?? EMPTY);
  }, [map, data]);

  // As text, so that another method version or quality rule of the same basin leaves the view alone.
  const extent = gridBounds(data)?.join() ?? '';
  const points = fit === 'sites' ? (data.sites?.sites ?? []).filter((s) => s.lon !== undefined && (!selected.length || selected.includes(s.id))).map((s) => [s.lon!, s.lat!]).flat().join() : '';
  useEffect(() => {
    if (!map || !(points || extent)) return;
    const pts = points.split(',').map(Number), lon = pts.filter((_, i) => i % 2 === 0), lat = pts.filter((_, i) => i % 2 === 1);
    const go = () => { if (points) map.fitBounds([Math.min(...lon), Math.min(...lat), Math.max(...lon), Math.max(...lat)], { padding: 60, maxZoom: 16.5, duration: 0 }); else map.fitBounds(extent.split(',').map(Number) as [number, number, number, number], { padding: 14, duration: 0 }); };
    go();
    // The panel may still change its height after the map has started. The reader's own zoom or pan ends this.
    const stop = (e: { originalEvent?: unknown }) => { if (e.originalEvent) map.off('resize', go); };
    map.on('resize', go); map.on('movestart', stop);
    return () => { map.off('resize', go); map.off('movestart', stop); };
  }, [map, extent, points]);

  // Raster
  useEffect(() => {
    if (!map || !(spec || ready)) return;
    const url = picture ? data.base + picture : !shown ? BLANK : grid.data && spec ? paint(grid.data, spec.width, spec.height, layer, filter).toDataURL() : undefined;
    if (!url) return; // keep the previous image while the next one loads
    const coordinates = picture && picture === ready?.file ? ready.corners : (spec?.corners ?? ready!.corners);
    const src = map.getSource('raster') as ImageSource | undefined;
    if (src) src.updateImage({ url, coordinates });
    else {
      map.addSource('raster', { type: 'image', url, coordinates });
      map.addLayer({ id: 'raster', type: 'raster', source: 'raster', paint: { 'raster-resampling': 'nearest', 'raster-fade-duration': 0 } }, 'streams-area');
    }
  }, [map, spec, data.base, picture, ready, shown, grid.data, layer, filter]);

  useEffect(() => { if (map?.getLayer('raster')) map.setPaintProperty('raster', 'raster-opacity', opacity); }, [map, opacity, grid.data, picture]);

  useEffect(() => {
    if (!map) return;
    for (const [id, on] of [['boundary', overlays.boundary], ['streams', overlays.streams], ['streams-area', overlays.streams], ['osm', overlays.basemap]] as const)
      map.setLayoutProperty(id, 'visibility', on ? 'visible' : 'none');
  }, [map, overlays]);

  // Sites, with photo and survey rings
  useEffect(() => {
    if (!map) return;
    const recs = data.survey?.records ?? [], features: GeoJSON.Feature[] = [], markers: maplibregl.Marker[] = [];
    if (overlays.sites || overlays.photos || overlays.survey)
      for (const s of data.sites?.sites ?? []) {
        const at: [number, number] | null = s.lon !== undefined ? [s.lon, s.lat!] : s.approximate ? [s.approximate.x, s.approximate.y] : null;
        if (!at) continue;
        const own = recs.filter((r) => r.siteId === s.id);
        const mark = overlays.photos && own.some((r) => r.photos.length) ? 'photos' : overlays.survey && own.length ? 'survey' : '';
        if (!overlays.sites && !mark) continue;
        features.push({ type: 'Feature', properties: { id: s.id, approx: s.lon === undefined, selected: selected.includes(s.id), dot: overlays.sites, mark }, geometry: { type: 'Point', coordinates: at } });
        const el = document.createElement('span');
        el.className = 'site-label';
        el.textContent = s.id;
        markers.push(new maplibregl.Marker({ element: el, anchor: 'left', offset: [8, -7] }).setLngLat(at).addTo(map));
      }
    (map.getSource('sites') as GeoJSONSource).setData({ type: 'FeatureCollection', features });
    // Hide labels that would cover another one; selected sites come first.
    const order = features.map((f, i) => ({ el: markers[i].getElement(), at: markers[i].getLngLat(), first: !!f.properties?.selected })).sort((a, b) => +b.first - +a.first);
    const declutter = () => {
      const taken: { x: number; y: number }[] = [];
      for (const o of order) {
        const p = map.project(o.at), hit = taken.some((t) => Math.abs(t.x - p.x) < 34 && Math.abs(t.y - p.y) < 13);
        o.el.style.visibility = hit ? 'hidden' : '';
        if (!hit) taken.push(p);
      }
    };
    declutter();
    map.on('move', declutter);
    return () => { map.off('move', declutter); markers.forEach((k) => k.remove()); };
  }, [map, data, overlays, selected]);

  // Polygon and inspected pixel
  useEffect(() => {
    if (!map) return;
    const features: GeoJSON.Feature[] = polygon.map((p) => ({ type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: p } }));
    if (polygon.length > 1) features.unshift({ type: 'Feature', properties: {}, geometry: polygon.length > 2 ? { type: 'Polygon', coordinates: [[...polygon, polygon[0]]] } : { type: 'LineString', coordinates: polygon } });
    (map.getSource('draw') as GeoJSONSource).setData({ type: 'FeatureCollection', features });
  }, [map, polygon]);

  useEffect(() => {
    if (!map) return;
    const c = pixel && spec ? cellAt(spec, pixel[0], pixel[1]) : null;
    let fc = EMPTY;
    if (c && spec) {
      const [tl, tr, br, bl] = spec.corners;
      const at = (u: number, v: number): [number, number] => [0, 1].map((k) => (1 - v) * ((1 - u) * tl[k] + u * tr[k]) + v * ((1 - u) * bl[k] + u * br[k])) as [number, number];
      const [u0, u1, v0, v1] = [c.col / spec.width, (c.col + 1) / spec.width, c.row / spec.height, (c.row + 1) / spec.height];
      fc = { type: 'FeatureCollection', features: [{ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: [at(u0, v0), at(u1, v0), at(u1, v1), at(u0, v1), at(u0, v0)] } }] };
    }
    (map.getSource('pixel') as GeoJSONSource).setData(fc);
  }, [map, pixel, spec]);

  const cell = cursor && spec ? cellAt(spec, cursor[0], cursor[1]) : null;
  const utm = cursor ? lonLatToUtm(cursor[0], cursor[1]) : null;
  const value = cell && grid.data ? grid.data[cell.index] : NaN;
  const refit = () => { const b = gridBounds(data); if (map && b) map.fitBounds(b, { padding: 14, duration: 0 }); };

  return (
    <div className={`relative isolate min-h-0 overflow-hidden bg-[#eef1f2] ${className}`} data-testid="map" data-ready={map ? 'true' : 'false'}>
      <div ref={box} className="!absolute inset-0" role="region" aria-label={`${tx('Map', '지도')}: ${tx(layer.title)} ${layer.temporal === 'static' ? '' : date}`} />
      {controls && (
        <div className="absolute right-2 top-2 flex flex-col rounded-sm border border-line bg-panel">
          {([[Plus, tx('Zoom in', '확대'), () => map?.zoomIn()], [Minus, tx('Zoom out', '축소'), () => map?.zoomOut()], [LocateFixed, tx('Fit basin', '유역 전체'), refit]] as const).map(([Icon, label, fn]) => (
            <button key={label} type="button" aria-label={label} title={label} onClick={() => void fn()} className="flex size-8 items-center justify-center border-b border-line last:border-0 hover:bg-sunken max-md:size-10"><Icon size={16} /></button>
          ))}
        </div>
      )}
      {(failed || (isRaster && !shown)) && (
        <div role="status" className="absolute left-1/2 top-1/2 max-w-[80%] -translate-x-1/2 -translate-y-1/2 border border-line bg-panel px-4 py-3 text-center">
          <strong className="font-medium">{failed ? tx('This browser cannot display the map (WebGL is off)', 'WebGL을 사용할 수 없어 지도를 표시할 수 없습니다') : tx('Data unavailable', '자료 없음')}</strong>
          {!failed && <p className="text-[12.5px] text-muted">{tx(layer.title)}{layer.temporal === 'dated' && date ? ` · ${date}` : ''}</p>}
          {!failed && layer.unavailableReason && <p className="text-[12.5px] text-muted">{layer.unavailableReason}</p>}
          {!failed && layer.entries && layer.temporal === 'dated' && <NearestDate layer={layer} date={date} />}
        </div>
      )}
      {grid.error && <div role="alert" className="absolute inset-x-2 top-2 mr-12 border border-red-700 bg-panel px-3 py-2">{tx('This layer failed to load. Reload the page to try again.', '레이어를 불러오지 못했습니다. 페이지를 새로고침해 주세요.')}</div>}
      <output className="num pointer-events-none absolute bottom-0 right-0 hidden bg-white/85 px-2 py-0.5 text-[11.5px] md:block" data-testid="cursor">
        {cursor && utm ? `${num(cursor[1], 5)}°N ${num(cursor[0], 5)}°E · E ${utm[0].toFixed(0)} N ${utm[1].toFixed(0)}${cell && !rgb ? ` · ${displayValue(layer, value, tx)}` : ''}` : `EPSG:32652 · ${spec ? `${spec.transform[0]} m` : '20 m'}`}
      </output>
    </div>
  );
}
