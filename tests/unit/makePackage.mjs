/**
 * Synthetic package in the shape of data_contract_v1, for tests and for trying the import:
 *   node tests/unit/makePackage.mjs <out.tar.gz> [study.json] [v1.1]
 * Every number is invented.
 */
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { crc32, deflateSync } from 'node:zlib';
import { writeArrayBuffer } from 'geotiff';
import * as tar from 'tar';

export const W = 60, H = 50, T = [20, 0, 645320, 0, -20, 4071120];
const CORNERS = [[130.6283942, 36.77473547], [130.6418363, 36.7745515], [130.6416044, 36.7655414], [130.6281640, 36.7657253]];
/** Date, share of the basin that is valid. 0.74 passes the research rule only, 0.5 none, 0 holds no index at all. */
export const SCENES = [['2024-07-10', 1], ['2025-03-14', 1], ['2025-04-08', 1], ['2025-06-10', 0], ['2025-07-12', 0.5], ['2025-08-15', 0.74], ['2025-09-05', 1], ['2026-10-15', 1]];
export const EARLY = [['2024-04-05', 1], ['2025-04-08', 1]];
/** Two invented coefficient versions. The names are matched to layers by the study configuration, as for a v1 package. */
export const VERSIONS = [
  { id: 'synthetic_old', label: 'Synthetic old', model_role: 'legacy', alpha: 1.6, beta: 1.1, c_floor: 0.002, c_max: 0.9, note: 'Invented', match: ['rusle_c_*', 'rusle_a_fixed844_*', 'rusle_a_dyn844_*', 'rusle_a_idw_*'] },
  { id: 'synthetic_new', label: 'Synthetic new', model_role: 'unresolved', alpha: 1.9, beta: 1.2, c_floor: 0.003, c_max: 0.9, note: 'Invented', match: ['rusle_a_dynamic844_*'] },
];
export const STUDY = { ...JSON.parse(readFileSync(new URL('../../config/demo/study.json', import.meta.url), 'utf8')), method_versions: VERSIONS };
const RAMP = ['#7a5230', '#e6d6ab', '#6aa84f', '#0d4a2a'];

function png(paint) {
  const raw = Buffer.alloc((W * 4 + 1) * H);
  for (let r = 0; r < H; r++) for (let c = 0; c < W; c++) paint(r, c).forEach((v, k) => { raw[r * (W * 4 + 1) + 1 + c * 4 + k] = v; });
  const chunk = (type, data) => { const b = Buffer.concat([Buffer.from(type), data]), out = Buffer.alloc(data.length + 12); out.writeUInt32BE(data.length); b.copy(out, 4); out.writeUInt32BE(crc32(b), data.length + 8); return out; };
  const head = Buffer.alloc(13); head.writeUInt32BE(W, 0); head.writeUInt32BE(H, 4); head.set([8, 6, 0, 0, 0], 8);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
const inside = (r, c) => ((r - H / 2) / (H / 2 - 2)) ** 2 + ((c - W / 2) / (W / 2 - 2)) ** 2 < 1;
const cells = (f) => Array.from({ length: W * H }, (_, i) => f(Math.floor(i / W), i % W));
const q = (s, p) => { const k = p * (s.length - 1), i = Math.floor(k); return s[i] + (s[Math.min(i + 1, s.length - 1)] - s[i]) * (k - i); };
function stats(v) {
  const s = v.filter((x) => x !== null).sort((a, b) => a - b), n = s.length;
  if (!n) return { valid_pixel_count: 0, min: null, max: null, mean: null, median: null, std: null };
  const mean = s.reduce((a, b) => a + b, 0) / n;
  return { valid_pixel_count: n, min: s[0], max: s[n - 1], mean, median: q(s, 0.5), std: Math.sqrt(s.reduce((a, b) => a + (b - mean) ** 2, 0) / n), p25: q(s, 0.25), p75: q(s, 0.75), p95: q(s, 0.95) };
}
const TYPES = { float32: [Float32Array, -9999, 3], uint8: [Uint8Array, 255, 1], uint16: [Uint16Array, 65535, 1] };
async function tiff(v, dtype) {
  const [A, nd, format] = TYPES[dtype];
  return Buffer.from(await writeArrayBuffer(A.from(v, (x) => x ?? nd), { width: W, height: H, BitsPerSample: [A.BYTES_PER_ELEMENT * 8], SampleFormat: [format], ModelPixelScale: [20, 20, 0], ModelTiepoint: [0, 0, 0, T[2], T[5], 0], GTModelTypeGeoKey: 1, ProjectedCSTypeGeoKey: 32652, GTRasterTypeGeoKey: 1, GDAL_NODATA: String(nd) }));
}
const compact = (d) => d.replaceAll('-', ''), f32 = Math.fround;

/** `mutate(files)` lets a test break or extend one thing. The SHA-256 list is written afterwards. */
export async function makePackage(out, mutate = () => {}, version = 'v1') {
  const next = version === 'v1.1';
  const files = {}, layers = [], put = (p, d) => { files[p] = typeof d === 'string' || Buffer.isBuffer(d) ? d : JSON.stringify(d); };
  const mask = cells((r, c) => (inside(r, c) ? 1 : null)), basin = mask.filter(Boolean).length;
  const layer = async (id, variable, category, values, m = {}) => {
    const dtype = m.dtype ?? 'float32', v = values?.map((x) => (x === null ? null : dtype === 'float32' ? f32(x) : x)), dir = m.date ? `dynamic/${m.series ?? 'other'}/${compact(m.date)}` : 'static', base = `layers/${dir}/${id}`;
    if (v) put(`${base}.tif`, await tiff(v, dtype));
    const all = v ? stats(v) : null, lo = all?.min ?? 0, hi = Math.max(all?.max ?? 1, lo + 1e-6);
    put(`${base}.png`, png((r, c) => { const x = v ? v[r * W + c] : 0.5; return x === null ? [0, 0, 0, 0] : [Math.round((255 * (hi - x)) / (hi - lo)), 140, 60, 255]; }));
    layers.push({
      id, name_ko: m.ko ?? m.en ?? id, name_en: m.en ?? id, category, variable, unit: m.unit ?? '-', temporal_type: m.type ?? (m.date ? 'observation' : 'static'), date: m.date ?? null, period_start: m.period?.[0] ?? null, period_end: m.period?.[1] ?? null, series_id: m.series ?? null, month: m.month ?? null,
      kind: v ? (m.classes ? 'categorical' : 'continuous') : 'rgb', image_url: `${base}.png`, values_url: v ? `${base}.tif` : null, bounds: [CORNERS[3][0], CORNERS[2][1], CORNERS[1][0], CORNERS[0][1]], corners: CORNERS, crs: 'EPSG:3857', original_crs: 'EPSG:32652', transform: T, width: W, height: H, nodata: v ? TYPES[dtype][1] : null,
      legend: !v ? { type: 'rgb', bands: ['a', 'b', 'c'] } : m.classes ? { type: 'categorical', classes: m.classes } : { type: 'continuous', scale: 'linear', stops: RAMP.map((color, i) => ({ value: lo + ((hi - lo) * i) / 3, color })) },
      valid_fraction: all ? all.valid_pixel_count / (W * H) : 1, statistics: all, statistics_basin: v ? stats(v.filter((_, i) => mask[i])) : null, provenance_id: 'synthetic', quality_status: m.quality ?? 'validated', quality_notes: m.notes ?? null, ...(m.more ?? {}),
    });
    return v;
  };
  const classes = (names, colors, from = 1) => names.map((n, i) => ({ value: from + i, label_en: n, label_ko: n, color: colors[i] }));
  const within = (f) => cells((r, c) => (inside(r, c) ? f(r, c) : null)), everywhere = (f) => cells(f);

  await layer('basin_mask', 'basin_mask', 'spatial_reference', mask, { dtype: 'uint8', classes: classes(['Basin'], ['#888888']) });
  await layer('dem_20m', 'elevation', 'terrain', everywhere((r, c) => 100 + r * 6 + c * 3), { unit: 'm', en: 'Elevation', ko: '고도' });
  await layer('slope', 'slope', 'terrain', everywhere((r) => 5 + r * 0.6), { unit: 'degree', en: 'Slope', ko: '경사' });
  const severity = await layer('burn_severity', 'burn_severity', 'fire', within((r) => 1 + Math.floor((r / H) * 5)), { dtype: 'uint8', en: 'Burn severity', ko: '산불 피해등급', classes: classes(['Unburned', 'Low', 'Moderate-low', 'Moderate-high', 'High'], ['#d5dcd6', '#fee08b', '#fdae61', '#e4572e', '#7f1d3a']) });
  await layer('forest_type_2024', 'forest_type', 'land_cover', within((_, c) => Math.floor((c / W) * 3)), { dtype: 'uint8', en: 'Forest type', ko: '임상', classes: classes(['Other', 'Coniferous', 'Broadleaf'], ['#cccccc', '#1b6e3a', '#8bbf5a'], 0) });
  await layer('landcover_lv2', 'landcover', 'land_cover', everywhere((r) => (r < 25 ? 310 : 110)), { dtype: 'uint16', en: 'Land cover', ko: '토지피복', classes: [{ value: 110, label_en: 'Built-up', label_ko: '시가지', color: '#aa3333' }, { value: 310, label_en: 'Forest', label_ko: '산림', color: '#227744' }] });
  const K = await layer('rusle_k', 'K', 'rusle', within(() => 0.03)), LS = await layer('rusle_ls', 'LS', 'rusle', within((r) => 2 + r * 0.1));
  await layer('rusle_p', 'P', 'rusle', within(() => 1));
  const wind = 90, RD = { PRE: 1200, POST: 1100, AFTER: 1500 }, REF = { PRE: '2025-03-14', POST: '2025-04-08', AFTER: '2025-09-05' };
  await layer('rusle_r_fixed_844', 'R', 'rusle', within(() => 4000), { unit: 'MJ mm ha-1 h-1 yr-1', en: 'Fixed R', ko: '고정 R', period: ['2005-01-01', '2024-12-31'], type: 'period' });
  for (const [k, v] of Object.entries(RD)) await layer(`rusle_r_dyn844_${k.toLowerCase()}`, 'R', 'rusle', within(() => v), { unit: `MJ mm ha-1 h-1 (${wind} d)`, en: `Dynamic R ${k}` });

  const cut = { '2025-04-08': 0.35, '2025-08-15': 0.2, '2025-09-05': 0.15, '2026-10-15': 0.08 }, base = (r, c) => 0.3 + 0.4 * Math.sin(r / 9) ** 2 + 0.1 * (c / W);
  const observations = [], watershed = [], bySeverity = [], ndviOf = {};
  const scene = async (series, tag, [date, share]) => {
    const id = compact(date), ids = [], good = (c) => c < W * (share === 1 ? 1.01 : share), low = share < 0.7, more = { date, series, quality: low ? 'validated_low_coverage' : 'validated' }, of = (f) => cells((r, c) => (good(c) && share ? f(r, c) : null));
    const add = async (name, variable, category, v, m = {}) => { ids.push(`s2_${name}${tag}_${id}`); return layer(`s2_${name}${tag}_${id}`, variable, category, v, { ...more, ...m }); };
    await add('valid_mask', 'valid_mask', 'quality_mask', cells((_, c) => (share && good(c) ? 1 : 0)), { dtype: 'uint8', classes: classes(['Not valid', 'Valid'], ['#bbbbbb', '#0b7476'], 0) });
    await add('scl', 'scl', 'quality_mask', cells((_, c) => (share && good(c) ? 4 : 9)), { dtype: 'uint8', classes: [{ value: 4, label_en: 'Vegetation', label_ko: '식생', color: '#227744' }, { value: 9, label_en: 'Cloud', label_ko: '구름', color: '#eeeeee' }] });
    let ndvi = null, ndmi = null, nbr = null;
    if (share) {
      await add('true_color', 's2_true_color', 'imagery', null);
      ndvi = await add('ndvi', 'NDVI', 'spectral', of((r, c) => base(r, c) - (cut[date] ?? 0)), { en: `NDVI ${date}`, unit: 'index' });
      ndmi = await add('ndmi', 'NDMI', 'spectral', of((r, c) => base(r, c) - 0.3 - (cut[date] ?? 0)), { en: `NDMI ${date}`, unit: 'index' });
      nbr = await add('nbr', 'NBR', 'spectral', of((r, c) => base(r, c) + 0.05 - (cut[date] ?? 0)), { en: `NBR ${date}`, unit: 'index' });
    }
    const valid = share ? stats(ndvi.filter((_, i) => mask[i])).valid_pixel_count / basin : 0, flags = { accepted_primary_0p70: valid >= 0.7, accepted_package_0p85: valid >= 0.85 }, period = id.slice(0, 6);
    observations.push({ observation_id: `${series}:${period}`, series_id: series, period, observation_date: date, image_id: `${id}T000000_SYNTHETIC`, spacecraft: 'Synthetic', basin_valid_fraction_recomputed: valid, ...flags, index_data_available: !!share, layers: ids });
    const stat = (v, on) => { const s = stats(v ? v.filter((_, i) => mask[i] && on(i)) : []); return { n_group: basin, n_valid: s.valid_pixel_count, mean: s.mean, median: s.median }; };
    const row = (group, on) => ({ series_id: series, period, observation_date: date, basin_valid_fraction: valid, ...flags, group, NDVI: stat(ndvi, on), NDMI: stat(ndmi, on), NBR: stat(nbr, on), dNDVI: null, dNDMI: null });
    watershed.push(row('basin', () => true));
    for (let k = 1; k <= 5; k++) bySeverity.push(row(`sev${k}`, (i) => severity[i] === k));
    if (series === 's2_monthly_v1') {
      ndviOf[date] = ndvi;
      if (date >= '2025') await layer(`dndvi_${id}`, 'dNDVI', 'anomaly', cells((r, c) => (ndvi && ndvi[r * W + c] !== null ? -(cut[date] ?? 0) : null)), { date, series: 'anomaly_v1', quality: more.quality, en: `NDVI anomaly ${date}` });
    }
  };
  for (const s of SCENES) await scene('s2_monthly_v1', '', s);
  for (const s of EARLY) await scene('s2_early_april_v1', '_early', s);
  for (let m = 1; m <= 12; m++) await layer(`ndvi_baseline_${String(m).padStart(2, '0')}`, 'NDVI_baseline', 'baseline', everywhere((r, c) => base(r, c)), { type: 'climatology', month: m, series: 'baseline_2019_2024_v1' });

  const cover = (v, x) => v.map((n, i) => (n === null || !mask[i] ? null : Math.min(x.c_max, Math.max(x.c_floor, Math.exp((-x.alpha * n) / (x.beta - n)))))), loss = (R, C) => C.map((c, i) => (c === null ? null : R * K[i] * LS[i] * c)), scenarios = [];
  for (const [k, date] of Object.entries(REF)) {
    const C = await layer(`rusle_c_${k.toLowerCase()}`, 'C', 'rusle', cover(ndviOf[date], VERSIONS[0]), { date });
    for (const [name, src, R] of [['fixed844', 'Fixed844', 4000], ['dyn844', 'Dynamic844', RD[k]], ['idw', 'DynamicIDW', RD[k] * 1.1]]) {
      const A = await layer(`rusle_a_${name}_${k.toLowerCase()}`, 'A', 'rusle', loss(R, C), { date, unit: 't ha-1 yr-1' });
      for (const group of ['all', 'severity_1', 'severity_5']) scenarios.push({ scenario: src, domain: 'soil_excluding_water', variable: `A_${k}`, group, area_ha: 100, ...stats(A.filter((v, i) => v !== null && (group === 'all' || severity[i] === +group.at(-1)))) });
    }
  }
  if (!next) for (const [date, share] of SCENES) if (date >= '2025' && share >= 0.7) await layer(`rusle_a_dynamic844_${wind}d_${compact(date)}`, `A_dynamic_${wind}d`, 'rusle', loss(1300, cover(ndviOf[date], VERSIONS[1])), { date, series: 'synthetic_monthly_a', unit: `t ha-1 (${wind} d, conditional)`, quality: 'alternative_version', more: { [`R_${wind}_observed`]: 1300 } });

  if (next) {
    // As in v1.1: single dates and a monthly series of the main version, a recalculation for comparison, and declared archive results.
    const main = VERSIONS[1], method = (v, model_role, r_value = null) => ({ method_version: v.id, alpha: v.alpha, beta: v.beta, c_floor: v.c_floor, c_max: v.c_max, model_role, r_method: null, r_value, source_ndvi: null, source_mask: null, processing_date: '2026-12-01', validation_status: 'synthetic', provenance_id: 'synthetic' });
    for (const l of layers) if (VERSIONS[0].match.some((p) => l.id.startsWith(p.replace('*', '')))) Object.assign(l, { method: method(VERSIONS[0], 'legacy'), product_origin: 'existing_research_output' });
    for (const [k, date] of Object.entries(REF)) {
      const C = cover(ndviOf[date], main), t = k.toLowerCase(), more = { method: method(main, 'primary', 4000), product_origin: 'existing_reconstructed' };
      await layer(`rusle_c_primary_${t}`, 'C', 'rusle', C, { date, more }); await layer(`rusle_a_fixed844_primary_${t}`, 'A', 'rusle', loss(4000, C), { date, unit: 't ha-1 yr-1 (conditional)', more });
      for (const [name, R] of [['fixed844', 4000], ['dyn844', RD[k]], ['idw', RD[k] * 1.1]]) await layer(`rusle_a_${name}_${t}_again`, 'A', 'rusle', loss(R, C), { date, series: 'synthetic_9scenario', unit: 't ha-1 per 1 yr (conditional)', more: { method: method(main, 'sensitivity'), product_origin: 'derived_recomputation_v1_1' } });
    }
    for (const [date, share] of SCENES) if (share >= 0.7) {
      const C = cover(ndviOf[date], main), series = 'synthetic_primary_monthly', product_origin = date < '2025' ? 'derived_extension_v1_1' : 'existing_reconstructed', id = compact(date);
      await layer(`rusle_c_primary_${id}`, 'C', 'rusle', C, { date, series, more: { method: method(main, 'primary'), product_origin } });
      await layer(`rusle_a_fixed_primary_${id}`, 'A_fixed', 'rusle', loss(4000, C), { date, series, unit: 't ha-1 yr-1 (conditional)', more: { method: method(main, 'primary', 4000), product_origin } });
      await layer(`rusle_a_dynamic_primary_${id}`, 'A_dynamic', 'rusle', loss(1300, C), { date, series, unit: `t ha-1 per ${wind} d (conditional)`, more: { method: method(main, 'primary', 1300), product_origin, [`R_${wind}_observed`]: 1300 } });
    }
    put('statistics/c_factor_versions.json', {
      meta: { generated_at: '2026-12-01T00:00:00+09:00', primary: method(main, 'primary'), legacy: method(VERSIONS[0], 'legacy'), equivalent_ndvi_cap_primary: 0.9, units: {}, note: 'synthetic' },
      fixed_r_targets: ['PRE', 'POST', 'AFTER'].map((period, i) => ({ period, n: 111, mean_A: 10 + i, median_A: 5 + i, target_mean: 10 + i, target_median: 5 + i })),
      dynamic_september_targets: ['202409', '202509'].map((period, i) => ({ period, n: 222, [`R${wind}`]: 1300, A_fixed_mean: 20 + i, A_dyn_mean: 8 + i, NDVI_mean: 0.5 })),
      existing_monthly_a_reproduction: [], nine_scenarios_legacy_vs_primary: [], sensitivity_six_settings: [{ mask: 'synthetic', period: '202409', alpha: 1.6, c_floor: 0, n: 111, C_mean: 0.1, A_mean: 9, A_median: 4, A_p90: 15, A_p95: 20, floor_pixels: 0, floor_fraction: 0 }],
    });
  }

  const rolling = `meteorology/rolling_r_${wind}d.json`, day = (i) => new Date(Date.UTC(2024, 8, 1 + i)).toISOString().slice(0, 10), events = [['2025-07-01T03:10', '2025-07-01T09:40', 42.5, 21, 310, true], ['2025-08-03T11:00', '2025-08-03T12:00', 3, 2, 1.5, false]];
  put('manifest/dataset.json', {
    id: 'synthetic', version, ...(next ? { fire_dates: { research_reference_date: '2025-03-25' } } : {}), title_en: 'Synthetic contract package', title_ko: '합성 계약 패키지', synthetic: true, watershed_area_km2: (basin * 400) / 1e6, basin_cells_20m: basin, grid: { crs: 'EPSG:32652', transform: T, width: W, height: H, cell_size_m: 20 }, reference_dates: REF, fire_reach_date: '2025-03-25',
    temporal_coverage: { sentinel2: { first: SCENES[0][0], last: SCENES.at(-1)[0] }, aws844_precipitation: { first: '2024-09-01 00:01:00', last_interval_start: '2025-10-05 23:59:00' } },
    counts: { layers: layers.length, sentinel2: { n_scene_records: observations.length, n_monthly: SCENES.length, n_early_april: EARLY.length } }, files: { layers: 'manifest/layers.json', statistics: ['statistics/rusle_scenarios.json', ...(next ? ['statistics/c_factor_versions.json'] : [])], meteorology: ['meteorology/daily.json', rolling, 'meteorology/hourly/'] }, generated_at: '2026-12-01T00:00:00+09:00',
  });
  put('manifest/layers.json', { meta: { n_layers: layers.length }, layers }); put('manifest/observations.json', { meta: {}, observations, s2_individual_v1: [] });
  put('manifest/availability.json', { meta: {}, categories: { C: [{ item: 'monthly_baseline_nbr', status: 'missing', layer_ids: [], files: [], reason: 'Synthetic package has no NBR baseline' }] } });
  const ring = [...Array(41)].map((_, i) => { const t = (i / 40) * 2 * Math.PI, u = 0.5 + 0.47 * Math.cos(t), v = 0.5 + 0.47 * Math.sin(t); return [0, 1].map((k) => CORNERS[0][k] + u * (CORNERS[1][k] - CORNERS[0][k]) + v * (CORNERS[3][k] - CORNERS[0][k])); });
  put('boundaries/watershed.geojson', { type: 'FeatureCollection', features: [{ type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [ring] } }] });
  put('boundaries/streams.geojson', { type: 'FeatureCollection', features: [] });
  const table = (groups, data) => ({ meta: { groups, variables: ['NDVI', 'NDMI', 'NBR', 'dNDVI', 'dNDMI'] }, data }), group = (en, grouping, n_pixels = 100) => ({ name_ko: en, name_en: en, n_pixels, grouping });
  put('timeseries/watershed.json', table({ basin: group('Whole basin', 'watershed', basin) }, watershed));
  put('timeseries/severity.json', table(Object.fromEntries([1, 2, 3, 4, 5].map((k) => [`sev${k}`, group(`Class ${k}`, 'severity')])), bySeverity));
  put('timeseries/forest.json', table(Object.fromEntries([0, 1, 2].map((k) => [`frtp${k}`, group(['Other', 'Coniferous', 'Broadleaf'][k], 'forest')])), bySeverity.filter((r) => r.group < 'sev4').map((r) => ({ ...r, group: `frtp${r.group.at(-1) - 1}` }))));
  put('timeseries/terrain.json', table({ slope_low: group('Below 15°', 'slope_bins_deg'), slope_high: group('15° and more', 'slope_bins_deg') }, bySeverity.filter((r) => r.group < 'sev3').map((r) => ({ ...r, group: r.group === 'sev1' ? 'slope_low' : 'slope_high' }))));
  // One day is missing. It must stay missing.
  put('meteorology/daily.json', { meta: {}, data: [...Array(400)].map((_, i) => ({ date: day(i), precip_mm: i === 10 ? null : i % 7 ? 0 : 12, minutes_observed: i === 10 ? 0 : 1440, minutes_expected: 1440, completeness: i === 10 ? 0 : 1 })) });
  put('meteorology/monthly.json', { meta: {}, data: [...Array(14)].map((_, i) => ({ month: new Date(Date.UTC(2024, 8 + i, 1)).toISOString().slice(0, 7), precip_mm: 50 + i, completeness: 1, R_EI30: 100 * i, erosive_events: i })) });
  put('meteorology/annual.json', { meta: { fixed_R_reproduced: 3999.5, processed_at: '2026-12-01T00:00:00+09:00' }, data: [{ year: '2024', precip_mm: 200, completeness: 0.33, R_EI30: 600 }, { year: '2025', precip_mm: 560, completeness: 0.76, R_EI30: 8000 }] });
  put('meteorology/events.json', { meta: { separation: 'synthetic rule', n_events: events.length }, data: events.map(([start, end, rain, i30, ei, erosive]) => ({ event_id: `aws844_${compact(start).replace(':', '')}`, start_KST: start, end_KST: end, rain_mm: rain, I30_mm_h: i30, EI30: ei, erosive, complete: true })) });
  put(rolling, { meta: { rule: 'synthetic moving sum' }, data: ['2025-02-01', '2025-03-01', ...SCENES.filter(([d]) => d >= '2025').map(([d]) => d)].sort().map((date, i) => ({ date, window_start_inclusive: day(60 + i), window_end_exclusive: date, [`R_${wind}_observed`]: 1000 + 50 * i })) });
  for (const y of [2024, 2025]) put(`meteorology/hourly/aws844_${y}.json`, { meta: { year: y, columns: ['time_start', 'precip_mm', 'minutes_observed'] }, data: [...Array(240)].map((_, i) => [`${y}-09-${String(1 + Math.floor(i / 24)).padStart(2, '0')}T${String(i % 24).padStart(2, '0')}:00`, i % 11 ? 0 : 3, 60]) });
  put('statistics/summary.json', { meta: {}, basin: { cells: basin }, layers: {} });
  put('statistics/rusle_scenarios.json', { meta: { formula: 'A = R x K x LS x C x P', units: 't ha-1 yr-1', scenarios: {}, ...(next ? { method: { method_version: VERSIONS[0].id, model_role: 'legacy', alpha: VERSIONS[0].alpha, beta: VERSIONS[0].beta, c_floor: VERSIONS[0].c_floor, c_max: VERSIONS[0].c_max } } : {}) }, data: scenarios });
  put('metadata/methods.json', { meta: {}, methods: [{ id: 'm01', topic: 'datasets', status: 'confirmed_code', description: 'Synthetic', code_reference: [['', 'data1', 'someone', 'secret.py'].join('/')] }] });
  put('metadata/quality.json', { layer_validation: { status_counts: {} }, science_checks: [{ check_id: 'synthetic', group: 'grid', passed: true, criterion: 'synthetic' }] });
  put('metadata/version.json', { dataset_version: version, pipeline_version: '0.0.0', generated_at: '2026-12-01T00:00:00+09:00' });
  mutate(files);
  files.SHA256SUMS ??= Object.entries(files).map(([p, d]) => `${createHash('sha256').update(d).digest('hex')}  ${p}`).join('\n');
  const dir = mkdtempSync(path.join(tmpdir(), 'pkg-'));
  for (const [p, d] of Object.entries(files)) { const f = path.join(dir, 'web_dataset', p); mkdirSync(path.dirname(f), { recursive: true }); writeFileSync(f, d); }
  await tar.c({ gzip: { level: 1 }, file: out, cwd: dir }, ['web_dataset']);
  rmSync(dir, { recursive: true, force: true });
  return files;
}
/** Adds the fields of a v1.1 package to a v1 package. `roles` maps a version to its role. */
export function declareMethods(files, roles) {
  const m = JSON.parse(files['manifest/layers.json']);
  for (const l of m.layers) { const v = VERSIONS.find((x) => x.match.some((p) => l.id.startsWith(p.replace('*', '')))); if (v) Object.assign(l, { method_version: v.id, model_role: roles[v.id], alpha: v.alpha, beta: v.beta, c_floor: v.c_floor, c_max: v.c_max }); }
  files['manifest/layers.json'] = JSON.stringify(m);
}
if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const [out, study] = process.argv.slice(2, 4).map((p) => path.resolve(p));
  for (const p of [out, study].filter(Boolean)) mkdirSync(path.dirname(p), { recursive: true });
  await makePackage(out, undefined, process.argv[4]);
  if (study) writeFileSync(study, JSON.stringify(STUDY));
  console.log(`Wrote ${out}`);
}
