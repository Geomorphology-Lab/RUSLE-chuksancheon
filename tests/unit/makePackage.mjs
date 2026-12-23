/** Synthetic web_dataset package for tests and for trying the import: node tests/unit/makePackage.mjs <out.tar.gz> */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { crc32, deflateSync } from 'node:zlib';
import { writeArrayBuffer } from 'geotiff';
import * as tar from 'tar';

export const W = 60, H = 50, T = [20, 0, 645320, 0, -20, 4071120];
const CORNERS = [[130.6283942, 36.77473547], [130.6418363, 36.7745515], [130.6416044, 36.7655414], [130.6281640, 36.7657253]];
export const DATES = ['2025-03-14', '2025-04-08', '2025-09-05', '2026-10-15'];
const HEX = ['#7a5230', '#e6d6ab', '#6aa84f', '#0d4a2a'];

function png(paint) {
  const raw = Buffer.alloc((W * 4 + 1) * H);
  for (let r = 0; r < H; r++) for (let c = 0; c < W; c++) paint(r, c).forEach((v, k) => { raw[r * (W * 4 + 1) + 1 + c * 4 + k] = v; });
  const chunk = (type, data) => { const b = Buffer.concat([Buffer.from(type), data]), out = Buffer.alloc(data.length + 12); out.writeUInt32BE(data.length); b.copy(out, 4); out.writeUInt32BE(crc32(b), data.length + 8); return out; };
  const head = Buffer.alloc(13); head.writeUInt32BE(W, 0); head.writeUInt32BE(H, 4); head.set([8, 6, 0, 0, 0], 8);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
const inside = (r, c) => ((r - H / 2) / (H / 2 - 2)) ** 2 + ((c - W / 2) / (W / 2 - 2)) ** 2 < 1;
const grid = (f) => Float32Array.from({ length: W * H }, (_, i) => { const r = Math.floor(i / W), c = i % W; return inside(r, c) ? f(r, c) : -9999; });
const mean = (a) => { const v = a.filter((x) => x !== -9999); return v.reduce((s, x) => s + x, 0) / v.length; };

/** `mutate(files)` lets a test break one thing. */
export async function makePackage(out, mutate = () => {}) {
  const files = {}, layers = [], put = (p, d) => { files[p] = typeof d === 'string' || Buffer.isBuffer(d) ? d : JSON.stringify(d); };
  const cell = (r, c) => 0.3 + 0.4 * Math.sin(r / 9) ** 2 + 0.1 * (c / W), loss = { [DATES[0]]: 0, [DATES[1]]: 0.35, [DATES[2]]: 0.15, [DATES[3]]: 0.08 };
  const layer = (id, variable, date, values, more = {}) => {
    const ext = more.ext ?? 'bin', dir = date ? 'dynamic' : 'static', base = `layers/${dir}/${id}`, n = values.filter((v) => v !== -9999).length;
    put(`${base}.${ext}`, more.bytes ?? Buffer.from(values.buffer));
    if (more.image) put(`${base}.png`, png((r, c) => { const v = values[r * W + c]; return v === -9999 ? [0, 0, 0, 0] : [Math.round(255 * (1 - Math.min(1, Math.max(0, v)))), 140, 60, 255]; }));
    layers.push({ id, name_ko: more.ko ?? id, name_en: more.en ?? id, category: more.category ?? 'vegetation', variable, unit: more.unit ?? '1', temporal_type: date ? 'dynamic' : 'static', date: date ?? null,
      period_start: more.period?.[0] ?? null, period_end: more.period?.[1] ?? null, image_url: more.image ? `${base}.png` : null, values_url: `${base}.${ext}`, bounds: null, corners: more.image ? CORNERS : null,
      crs: 'EPSG:3857', original_crs: 'EPSG:32652', dtype: 'float32', transform: T, width: W, height: H, nodata: -9999, legend: more.legend ?? null, valid_fraction: n / values.length > 0.5 ? 0.98 : 0.5,
      statistics: { mean: mean(values), n }, provenance_id: 'synthetic', quality_status: 'pass' });
    return values;
  };
  const ndviLegend = { type: 'continuous', min: 0, max: 0.9, colors: HEX }, K = 0.03, R = 5000;
  layer('dem', 'dem', null, grid((r, c) => 100 + r * 6 + c * 3), { ext: 'tif', category: 'terrain', unit: 'm', en: 'Elevation', ko: '고도' });
  files['layers/static/dem.tif'] = Buffer.from(await writeArrayBuffer(grid((r, c) => 100 + r * 6 + c * 3), { width: W, height: H, ModelPixelScale: [20, 20, 0], ModelTiepoint: [0, 0, 0, T[2], T[5], 0], GTModelTypeGeoKey: 1, ProjectedCSTypeGeoKey: 32652, GTRasterTypeGeoKey: 1, GDAL_NODATA: '-9999' }));
  layer('slope', 'slope', null, grid((r) => 5 + r * 0.6), { category: 'terrain', unit: 'degree' });
  layer('burn_severity', 'burn_severity', null, grid((r) => 1 + Math.floor((r / H) * 5)), { category: 'wildfire', legend: { type: 'categorical', classes: ['Unburned', 'Low', 'Moderate-low', 'Moderate-high', 'High'].map((n, i) => ({ value: i + 1, label_en: n, label_ko: n, color: ['#d5dcd6', '#fee08b', '#fdae61', '#e4572e', '#7f1d3a'][i] })) } });
  layer('k_factor', 'K', null, grid(() => K), { category: 'erosion' });
  const ls = layer('ls_factor', 'LS', null, grid((r) => 2 + r * 0.1), { category: 'erosion' });
  const obs = [], severity = [];
  for (const d of DATES) {
    const ndvi = layer(`ndvi_${d}`, 'ndvi', d, grid((r, c) => cell(r, c) - loss[d]), { image: true, legend: ndviLegend, en: 'NDVI', ko: 'NDVI' });
    layer(`delta_ndvi_${d}`, 'delta_ndvi', d, grid(() => -loss[d]), { en: 'NDVI anomaly', ko: 'NDVI 편차' });
    const c = layer(`c_factor_${d}`, 'c_factor', d, ndvi.map((v) => (v === -9999 ? v : Math.min(0.9, Math.max(0.002, Math.exp((-1.6 * v) / (1.1 - v)))))), { category: 'erosion' });
    const a = layer(`rusle_a_${d}`, 'rusle_a', d, c.map((v, i) => (v === -9999 ? v : R * K * ls[i] * v)), { category: 'erosion', unit: 't/ha/yr', period: ['2024-03-14', d] });
    obs.push({ date: d, valid_fraction: 0.98, ndvi: mean(ndvi), ndmi: 0.2, nbr: 0.5, c_factor: mean(c), rusle_a: mean(a), r_factor: R });
    for (let k = 1; k <= 5; k++) severity.push({ date: d, class_id: k, class_name: `Class ${k}`, n_pixels: 100, ndvi: 0.6 - (loss[d] * k) / 5, delta_ndvi: -(loss[d] * k) / 5 });
  }
  put('manifest/dataset.json', { title: 'Synthetic contract package', synthetic: true, conditions: { PRE: DATES[0], POST: DATES[1], AFTER: DATES[2], LATEST: DATES[3] } });
  put('manifest/layers.json', { layers }); put('manifest/observations.json', { observations: obs });
  put('manifest/availability.json', [{ variable: 'cumulative_deficit', available: false, reason: 'No definition' }]);
  const ring = [...Array(41)].map((_, i) => { const t = (i / 40) * 2 * Math.PI, u = 0.5 + 0.47 * Math.cos(t), v = 0.5 + 0.47 * Math.sin(t); return [0, 1].map((k) => CORNERS[0][k] + u * (CORNERS[1][k] - CORNERS[0][k]) + v * (CORNERS[3][k] - CORNERS[0][k])); });
  put('boundaries/watershed.geojson', { type: 'FeatureCollection', features: [{ type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [ring] } }] });
  put('boundaries/streams.geojson', { type: 'FeatureCollection', features: [] });
  put('timeseries/watershed.json', { records: obs }); put('timeseries/severity.json', { records: severity });
  put('timeseries/forest.json', { records: [] }); put('timeseries/terrain.json', { slope: severity.filter((r) => r.class_id < 3) });
  put('meteorology/daily.json', [...Array(400)].map((_, i) => ({ date: new Date(Date.UTC(2024, 8, 1 + i)).toISOString().slice(0, 10), rain_mm: i % 7 ? 0 : 12 })));
  put('meteorology/monthly.json', [...Array(14)].map((_, i) => ({ month: new Date(Date.UTC(2024, 8 + i, 1)).toISOString().slice(0, 7), rain_mm: 50 + i, ei30: 100 * i, rolling_12m_r: i > 10 ? R : null })));
  put('meteorology/events.json', [{ start: '2025-07-01 03:10', end: '2025-07-01 09:40', total_mm: 42.5, i30: 21, ei30: 310 }]);
  put('statistics/summary.json', {}); put('statistics/rusle_scenarios.json', [{ r_condition: 'PRE', c_condition: 'POST', r_value: R, mean: 12.3, median: 8 }]);
  put('metadata/methods.json', { r_factor: { algorithm: 'synthetic' }, fixed_r: { value: 4000, period: 'synthetic' } }); put('metadata/quality.json', {}); put('metadata/version.json', { generated_at: '2026-12-01T00:00:00Z', version: 'v0' });
  mutate(files);
  const dir = mkdtempSync(path.join(tmpdir(), 'pkg-'));
  for (const [p, d] of Object.entries(files)) { const f = path.join(dir, 'web_dataset', p); mkdirSync(path.dirname(f), { recursive: true }); writeFileSync(f, d); }
  await tar.c({ gzip: true, file: out, cwd: dir }, ['web_dataset']);
  rmSync(dir, { recursive: true, force: true });
  return files;
}
if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) { mkdirSync(path.dirname(path.resolve(process.argv[2])), { recursive: true }); await makePackage(path.resolve(process.argv[2])); console.log(`Wrote ${process.argv[2]}`); }
