import registry from '@config/layers.json';
import qaqc from '@config/qaqc.json';
import project from '@config/project.json';
import type { Climatology, ConditionKey, Corners, EventsFile, GridSpec, GroupClass, GroupsFile, IndicesFile, Layer, Manifest, Observation, RainTotals, RFactorFile, Scenario } from '@/types/data';
import { cellsInPolygon } from '@/utils/raster';
import { utmToLonLat } from '@/utils/utm';
import { findKey, layerIdFor, norm, numOf, percent, pick, rowsOf, textOf, type Column, type Row } from './fields';
import { readLegend, unitText } from './legend';
import type { ContractFiles, ContractLayer } from './types';
import { latticeOffset, sourceGrid, type SourceGrid } from './values';

export interface Adapted {
  manifest: Manifest;
  boundary: GeoJSON.FeatureCollection | null; streams: GeoJSON.FeatureCollection | null;
  indices: IndicesFile | null; events: EventsFile | null; rFactor: RFactorFile | null; groups: GroupsFile | null; rainTotals: RainTotals | null; scenarios: Scenario[] | null;
  /** values_url -> the layer entry that describes it */
  values: Map<string, ContractLayer>;
  synthetic: boolean;
  /** Things in the package the UI could not use, shown on the Data & Methods page. */
  issues: string[];
}

const DAY = /^\d{4}-\d{2}-\d{2}/;
const isoDate = (v: unknown): string | null => {
  const s = String(v ?? '');
  return DAY.test(s) ? s.slice(0, 10) : /^\d{8}$/.test(s) ? `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6)}` : null;
};
const REJECTED = /fail|reject|invalid|unusable/i;
const fc = (x: unknown) => ((x as GeoJSON.FeatureCollection | null)?.type === 'FeatureCollection' ? (x as GeoJSON.FeatureCollection) : null);

function corners(g: SourceGrid): Corners {
  const [a, , c, , e, f] = g.transform, x1 = c + a * g.width, y1 = f + e * g.height;
  return [utmToLonLat(c, f), utmToLonLat(x1, f), utmToLonLat(x1, y1), utmToLonLat(c, y1)];
}

/** Pure conversion from the delivered package to the data model every page already uses. */
export function adaptWebDataset(files: ContractFiles, mode: Manifest['mode']): Adapted {
  const issues: string[] = [], meta = (files['manifest/dataset.json'] ?? {}) as Row;
  const entries = rowsOf(files['manifest/layers.json']) as unknown as ContractLayer[];
  const boundary = fc(files['boundaries/watershed.geojson']), values = new Map<string, ContractLayer>();

  // Reference grid: the one most value layers use.
  const count = new Map<string, { g: SourceGrid; n: number }>();
  for (const l of entries) {
    const g = l.values_url ? sourceGrid(l) : null;
    if (!g) continue;
    const k = [...g.transform, g.width, g.height].join(), hit = count.get(k);
    if (hit) hit.n++; else count.set(k, { g, n: 1 });
  }
  const ref = [...count.values()].sort((a, b) => b.n - a.n)[0]?.g ?? null;
  const grid: GridSpec | null = ref ? { ...ref, crs: qaqc.crs, corners: corners(ref), basinPixels: 0, basinAreaKm2: 0 } : null;
  if (grid) {
    const rings = (boundary?.features ?? []).flatMap((f) => (f.geometry.type === 'Polygon' ? [f.geometry.coordinates[0]] : f.geometry.type === 'MultiPolygon' ? f.geometry.coordinates.map((p) => p[0]) : []));
    const mask = new Uint8Array(grid.width * grid.height);
    for (const r of rings) cellsInPolygon(grid, r as [number, number][]).forEach((v, i) => { if (v) mask[i] = 1; });
    grid.basinPixels = Number(findKey(meta, ['basin_pixels', 'watershed_pixels', 'n_basin_pixels'])) || mask.reduce((a, b) => a + b, 0);
    grid.basinAreaKm2 = (grid.basinPixels * Math.abs(grid.transform[0] * grid.transform[4])) / 1e6;
  }

  // Layers: entries of the same variable become one layer with one file per date.
  const out = new Map<string, Layer>((registry.layers as unknown as Layer[]).map((l) => [l.id, { ...l, classes: (l.classes as unknown) === 'firemon' ? (qaqc.firemon.classes as Layer['classes']) : Array.isArray(l.classes) ? l.classes : l.classes ? [] : undefined }]));
  const known = new Set(out.keys()), groups = (registry.groups as Manifest['groups']).map((g) => ({ ...g })), reasons = new Map<string, string>(), fractions = new Map<string, number>();
  for (const l of entries) {
    if (!l || !l.id || !l.variable) { issues.push('A layer without id or variable was skipped'); continue; }
    let id = layerIdFor(l.variable, l.id);
    const base = known.has(id) ? out.get(id)! : undefined, monthly = /month|climat/i.test(l.temporal_type) && !isoDate(l.date);
    const temporal: Layer['temporal'] = base?.temporal ?? (/static|const/i.test(l.temporal_type) ? 'static' : id.endsWith('_baseline') || monthly ? 'monthly' : 'dated');
    const date = isoDate(l.date) ?? isoDate(l.period_end);
    const month = /^\d{1,2}$/.test(String(l.date ?? '')) ? String(l.date).padStart(2, '0') : (date?.slice(5, 7) ?? /(?:^|[^0-9])(0[1-9]|1[0-2])$/.exec(l.id)?.[1]);
    const key = temporal === 'static' ? 'static' : temporal === 'monthly' ? month : date;
    if (!key) { issues.push(`${l.id}: no usable date`); continue; }
    if (REJECTED.test(l.quality_status ?? '')) { issues.push(`${l.id}: not shown, quality_status is ${l.quality_status}`); reasons.set(id, `quality_status: ${l.quality_status}`); continue; }
    if (!l.image_url && !l.values_url) { reasons.set(id, 'The package lists this layer without a file'); continue; }
    const taken = out.get(id)?.asset;
    if (taken && (taken.files[key] || taken.images?.[key])) id = norm(l.id); // a second scenario for the same date stays a separate layer
    let layer = out.get(id);
    if (!layer) {
      let group = groups.find((g) => norm(g.id) === norm(l.category) || norm(g.title.en) === norm(l.category));
      if (!group) groups.push((group = { id: norm(l.category) || 'other', title: { en: l.category || 'Other', ko: l.category || '기타' } }));
      layer = { id, group: id.endsWith('_baseline') ? 'internal' : group.id, title: { en: l.name_en || l.id, ko: l.name_ko || l.name_en || l.id }, kind: l.values_url ? 'continuous' : 'rgb', temporal, unit: l.unit ? unitText(l.unit) : undefined, palette: 'gray' };
      out.set(id, layer);
    }
    if (!layer.asset) {
      layer.asset = { dtype: 'external', files: {}, images: {}, statistics: {}, range: null };
      if (l.unit) layer.unit = unitText(l.unit);
      Object.assign(layer, readLegend(l.legend));
    }
    if (l.values_url) {
      const g = sourceGrid(l);
      if (g && ref && latticeOffset(g, ref)) { layer.asset.files[key] = l.values_url; values.set(l.values_url, l); }
      else issues.push(`${l.id}: values are not on the reference grid, so only the image is used`);
    }
    if (l.statistics) layer.asset.statistics![key] = l.statistics;
    if (l.image_url && l.corners?.length === 4) layer.asset.images![key] = { file: l.image_url, corners: l.corners as Corners };
    if (id === 'ndvi' && typeof l.valid_fraction === 'number') fractions.set(key, l.valid_fraction * 100);
  }
  for (const row of rowsOf(files['manifest/availability.json'])) {
    const id = layerIdFor(String(row.variable ?? row.layer ?? row.id ?? ''), String(row.id ?? '')), reason = row.reason_en ?? row.reason ?? row.note ?? row.message;
    if (reason && (row.available === false || /unavail|missing/i.test(String(row.status ?? '')))) reasons.set(id, String(reason));
  }
  for (const [id, reason] of reasons) { const l = out.get(id); if (l && !l.asset) l.unavailableReason = reason; }

  // Observations: the table when present, layer statistics otherwise.
  const obs = new Map<string, Observation & { r?: number | null }>(), flags = new Map<string, boolean>();
  const at = (d: string) => { let o = obs.get(d); if (!o) obs.set(d, (o = { date: d, coverage: 0, source: 'table', ndvi: null, ndmi: null, nbr: null })); return o; };
  const VARS = ['ndvi', 'ndmi', 'nbr', 'c', 'a', 'aFixed', 'r'] as const;
  for (const row of [...rowsOf(files['manifest/observations.json']), ...rowsOf(files['timeseries/watershed.json'])]) {
    const d = isoDate(pick(row, 'date'));
    if (!d) continue;
    const o = at(d), cov = percent(numOf(row, 'coverage')), ok = pick(row, 'valid') ?? row.quality_status;
    if (cov !== null) o.coverage = cov;
    if (typeof ok === 'boolean') flags.set(d, ok); else if (typeof ok === 'string' && REJECTED.test(ok)) flags.set(d, false);
    const long = textOf(row, 'variable');
    if (long) {
      const id = layerIdFor(long, ''), k = ({ c_factor: 'c', rusle_a: 'a', rusle_a_fixed: 'aFixed', r_factor: 'r' } as Record<string, (typeof VARS)[number]>)[id] ?? id;
      if ((VARS as readonly string[]).includes(k)) o[k as 'ndvi'] = numOf(row, 'mean') ?? (typeof row.value === 'number' ? row.value : null);
    } else for (const k of VARS) { const v = numOf(row, k); if (v !== null) o[k as 'ndvi'] = v; }
  }
  const dated = [...new Set([...out.values()].filter((l) => l.temporal === 'dated' && l.asset).flatMap((l) => [...Object.keys(l.asset!.files), ...Object.keys(l.asset!.images ?? {})]))].sort();
  for (const l of entries) {
    const d = isoDate(l.date), mean = l.statistics && numOf(l.statistics, 'mean'), k = ({ ndvi: 'ndvi', ndmi: 'ndmi', nbr: 'nbr', c_factor: 'c', rusle_a: 'a', rusle_a_fixed: 'aFixed' } as Record<string, (typeof VARS)[number]>)[layerIdFor(String(l.variable), String(l.id))];
    if (d && k && typeof mean === 'number' && at(d)[k as 'ndvi'] == null) at(d)[k as 'ndvi'] = mean;
  }
  for (const d of dated) { const o = at(d); o.source = 'raster'; if (!o.coverage) o.coverage = fractions.get(d) ?? 0; }
  const minimum = qaqc.minimumValidBasinCoveragePct;
  const dates = dated.map((date) => { const c = obs.get(date)!.coverage; return { date, coveragePct: c, valid: flags.get(date) ?? c >= minimum }; });
  const latest = dates.filter((d) => d.valid).at(-1)?.date ?? null;
  const declared = (findKey(meta, ['conditions', 'reference_dates']) ?? {}) as Row;
  const conditions = Object.fromEntries((['PRE', 'POST', 'AFTER', 'LATEST'] as ConditionKey[]).map((k) => {
    const v = Object.entries(declared).find(([n]) => norm(n) === norm(k))?.[1];
    return [k, isoDate(v && typeof v === 'object' ? (v as Row).date : v) ?? (k === 'LATEST' ? latest : (project.referenceDates as Record<string, string>)[k])];
  }));

  // Erosivity
  const monthlyRows = rowsOf(files['meteorology/monthly.json']);
  const monthly = monthlyRows.map((r) => ({ month: String(pick(r, 'month') ?? '').slice(0, 7), r: numOf(r, 'ei30'), rolling12: numOf(r, 'rolling12') })).filter((m) => /^\d{4}-\d{2}$/.test(m.month) && (m.r !== null || m.rolling12 !== null));
  const byDate = Object.fromEntries([...obs.values()].filter((o) => typeof o.r === 'number').map((o) => [o.date, o.r!]));
  for (const l of entries) { const d = isoDate(l.date); if (d && layerIdFor(String(l.variable), String(l.id)) === 'r_factor' && l.statistics) { const v = numOf(l.statistics, 'mean'); if (v !== null) byDate[d] ??= v; } }
  const f = findKey([files['metadata/methods.json'], files['statistics/summary.json'], meta], ['fixed_r', 'r_fixed', 'fixed_r_value']);
  const fixedValue = typeof f === 'number' ? f : f && typeof f === 'object' ? Number((f as Row).value ?? NaN) : NaN;
  const methodText = findKey(files['metadata/methods.json'], ['r_factor', 'rainfall_erosivity', 'r_method', 'r']);
  const rFactor: RFactorFile = {
    fixed: Number.isFinite(fixedValue) ? { value: fixedValue, unit: String((f as Row)?.unit ?? 'MJ mm ha⁻¹ h⁻¹ yr⁻¹'), period: ((f as Row)?.period as string) ?? null, source: ((f as Row)?.source as string) ?? null } : null,
    byDate, monthly, p: 1, method: typeof methodText === 'string' ? methodText : methodText ? describeMethod(methodText as Row) : null,
    conditions: Object.fromEntries((Object.entries(conditions) as [ConditionKey, string | null][]).filter(([, d]) => d).map(([k, d]) => [k, { date: d!, value: byDate[d!] ?? null, period: period(entries, d!) }])),
  };

  const daily = rowsOf(files['meteorology/daily.json']).flatMap((r) => { const d = isoDate(pick(r, 'date')); return d ? [{ key: d, mm: numOf(r, 'mm'), completeness: percent(numOf(r, 'completeness')) }] : []; }).sort((a, b) => a.key.localeCompare(b.key));
  const rainMonths = monthlyRows.map((r) => ({ key: String(pick(r, 'month') ?? '').slice(0, 7), mm: numOf(r, 'mm'), completeness: percent(numOf(r, 'completeness')) })).filter((m) => /^\d{4}-\d{2}$/.test(m.key));
  const events = rowsOf(files['meteorology/events.json']).flatMap((r) => {
    const start = textOf(r, 'start'), end = textOf(r, 'end'), mm = numOf(r, 'eventMm');
    if (!start || !end || mm === null) return [];
    const iso = (s: string) => s.replace(' ', 'T').slice(0, 16);
    return [{ start: iso(start), end: iso(end), totalMm: mm, i30: numOf(r, 'i30'), maxHourlyMm: null, erosivity: numOf(r, 'ei30'), durationH: numOf(r, 'duration') ?? Math.round((Date.parse(`${iso(end)}Z`) - Date.parse(`${iso(start)}Z`)) / 360000) / 10 }];
  });

  const list = [...obs.values()].sort((a, b) => a.date.localeCompare(b.date));
  const scen = rowsOf(files['statistics/rusle_scenarios.json']).flatMap((r): Scenario[] => {
    const rc = textOf(r, 'rCond'), cc = textOf(r, 'cCond');
    if (!rc || !cc) return [];
    const v = (c: Column) => numOf(r, c), rr = r.r_value ?? r.R;
    return [{ r: rc, c: cc, rMode: textOf(r, 'rMode') ?? null, rValue: typeof rr === 'number' ? rr : null, mean: v('mean'), median: v('median'), sd: v('sd'), min: v('min'), max: v('max'), p90: v('p90'), p95: v('p95'), n: v('n'), areaHa: v('areaHa'), total: v('total') }];
  });
  if (files['statistics/rusle_scenarios.json'] && !scen.length) issues.push('statistics/rusle_scenarios.json: no R and C condition columns were recognised');

  return {
    manifest: {
      schemaVersion: 1, mode, status: entries.length ? 'ready' : 'empty', title: String(meta.title_en ?? meta.title ?? meta.name ?? project.region),
      generatedAt: (findKey([files['metadata/version.json'], meta], ['generated_at', 'created_at', 'created', 'build_date']) as string) ?? null,
      grid, conditions, latestValid: latest, dates, groups, layers: [...out.values()], resources: {},
    },
    boundary, streams: fc(files['boundaries/streams.geojson']), values, issues,
    indices: list.length ? { observations: list, climatology: climatology(files['timeseries/watershed.json']) } : null,
    events: events.length ? { method: typeof methodText === 'object' && methodText ? describeMethod(methodText as Row) : null, events } : null,
    rFactor, scenarios: scen.length ? scen : null,
    rainTotals: daily.length || rainMonths.some((m) => m.mm !== null) ? { daily, monthly: rainMonths } : null,
    groups: groupings(files),
    synthetic: findKey(meta, ['synthetic', 'is_synthetic', 'demo']) === true,
  };
}

const describeMethod = (r: Row) => Object.entries(r).filter(([, v]) => typeof v !== 'object').map(([k, v]) => `${k}: ${String(v)}`).join('; ') || null;

function period(entries: ContractLayer[], d: string): string | null {
  const hit = entries.find((l) => ['r_factor', 'rusle_a'].includes(layerIdFor(String(l.variable), String(l.id))) && isoDate(l.date) === d && l.period_start && l.period_end);
  return hit ? `${hit.period_start} – ${hit.period_end}` : null;
}

function climatology(data: unknown): Climatology | null {
  const rows = rowsOf(findKey(data, ['climatology', 'baseline', 'monthly_baseline']));
  if (!rows.length) return null;
  const blank = () => ({ p25: Array<number | null>(12).fill(null), median: Array<number | null>(12).fill(null), p75: Array<number | null>(12).fill(null) });
  const out: Climatology = { ndvi: blank(), ndmi: blank(), nbr: blank() };
  for (const r of rows) {
    const m = Number(r.month) - 1, i = norm(pick(r, 'variable') ?? 'ndvi') as keyof Climatology;
    if (!(m >= 0 && m < 12) || !out[i]) continue;
    for (const s of ['p25', 'median', 'p75'] as const) { const v = r[s]; if (typeof v === 'number') out[i][s][m] = v; }
  }
  return out;
}

const GROUP_VALUES: Column[] = ['ndvi', 'ndmi', 'nbr', 'ndvi_anomaly', 'ndmi_anomaly', 'nbr_anomaly', 'c', 'a'];
const GROUP_TITLES: Record<string, { en: string; ko: string }> = {
  severity: { en: 'Burn severity', ko: '산불 피해등급' }, forest: { en: 'Forest type', ko: '임상' }, slope: { en: 'Slope', ko: '경사' }, aspect: { en: 'Aspect', ko: '사면향' }, tpi: { en: 'Topographic position', ko: '지형 위치' }, terrain: { en: 'Terrain class', ko: '지형 구분' },
};

function groupings(files: ContractFiles): GroupsFile | null {
  const parts: [string, Row[]][] = [['severity', rowsOf(files['timeseries/severity.json'])], ['forest', rowsOf(files['timeseries/forest.json'])]];
  const terrain = files['timeseries/terrain.json'], flat = rowsOf(terrain);
  if (flat.length) for (const r of flat) {
    const g = norm(textOf(r, 'grouping') ?? 'terrain'), hit = parts.find(([k]) => k === g);
    if (hit) hit[1].push(r); else parts.push([g, [r]]);
  } else if (terrain && typeof terrain === 'object') for (const [k, v] of Object.entries(terrain)) if (rowsOf(v).length) parts.push([norm(k), rowsOf(v)]);
  const used = parts.filter(([, r]) => r.length);
  if (!used.length) return null;
  const dates = [...new Set(used.flatMap(([, rows]) => rows.map((r) => isoDate(pick(r, 'date'))).filter((d): d is string => !!d)))].sort();
  const result: GroupsFile['groupings'] = {};
  for (const [key, rows] of used) {
    const classes = new Map<string, GroupClass>();
    for (const r of rows) {
      const raw = textOf(r, 'classId'), i = dates.indexOf(isoDate(pick(r, 'date')) ?? '');
      if (raw === undefined || i < 0) continue;
      let c = classes.get(raw);
      if (!c) {
        const color = String(pick(r, 'color') ?? '');
        classes.set(raw, (c = { id: Number.isFinite(Number(raw)) ? Number(raw) : classes.size + 1, en: textOf(r, 'classEn') ?? raw, ko: textOf(r, 'classKo') ?? raw, color: /^#[0-9a-f]{6}$/i.test(color) ? color : null, pixels: 0, values: Object.fromEntries(GROUP_VALUES.map((k) => [k, Array<number | null>(dates.length).fill(null)])) }));
      }
      c.pixels = Math.max(c.pixels, numOf(r, 'n') ?? 0);
      for (const k of GROUP_VALUES) { const v = numOf(r, k); if (v !== null) c.values[k][i] = v; }
    }
    if (classes.size) result[key] = { title: GROUP_TITLES[key] ?? { en: key, ko: key }, classes: [...classes.values()].sort((a, b) => a.id - b.id) };
  }
  return Object.keys(result).length ? { dates, groupings: result, minimumClassPixels: 0, minimumClassCoveragePct: 0 } : null;
}
