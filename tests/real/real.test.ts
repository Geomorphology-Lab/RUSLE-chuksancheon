/**
 * The private dataset, read with the code of the site and compared with Rasterio.
 * Expected counts come from data_private/config/expected.json; no research value is written here.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { adaptWebDataset, readAnalysisSets, readDaily, readEvents, readGroups, readScenarios, scenarioMethod, type Adapted } from '@/services/contract/adapter';
import { rollingPath, CORE_FILES, type ContractLayer, type CoreFiles, valueSpec } from '@/services/contract/types';
import { decodeValues } from '@/services/contract/values';
import { expectedByVersion } from '../../scripts/data/lib.mjs';
import { withoutPaths } from '@/services/providers/webDatasetProvider';
import type { StudyConfig } from '@/types/data';
import { cellAt, cellsInPolygon, RasterStore, type Grid } from '@/utils/raster';
import { describe as stats } from '@/utils/stats';

const home = path.resolve(process.env.PRIVATE_DATA_DIR ?? 'data_private'), root = path.join(home, 'web_dataset'), have = existsSync(path.join(root, 'manifest/layers.json')) && existsSync(path.join(home, 'config/expected.json'));
if (!have) console.warn('The private dataset is not installed, so nothing was checked');
type Sample = { id: string; kind: string; lon: number; lat: number; row: number; col: number; value: number | null };
type Expected = { roles?: Record<string, number>; primaryOrigins?: Record<string, number>; layers: number; values: number; observations: number; events: number; series: Record<string, number>; research: number; strict: number; zeroValid: number; scenarios: number; quality: Record<string, number>; variables: Record<string, number>; pictureOnlyVariables: string[] };

describe.skipIf(!have)('private dataset', () => {
  const json = (p: string) => (existsSync(path.join(root, p)) ? JSON.parse(readFileSync(path.join(root, p), 'utf8')) : null);
  let version: string, files: CoreFiles, layers: ContractLayer[], want: Expected, study: StudyConfig | null, a: Adapted, ref: { samples: Sample[]; polygons: { id: string; ring: [number, number][]; stats: Record<string, number> | null }[] };
  const grids = new Map<string, Promise<Grid>>(), byId = new Map<string, ContractLayer>();
  const grid = (id: string) => { const l = byId.get(id)!; if (!grids.has(id)) { const b = readFileSync(path.join(root, l.values_url!)); grids.set(id, decodeValues(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer, valueSpec(l), a.manifest.grid!)); } return grids.get(id)!; };
  const view = (v = {}) => adaptWebDataset(files, 'private', v, study);

  beforeAll(() => {
    files = Object.fromEntries(CORE_FILES.map((p) => [p, json(p)])) as CoreFiles; files.rolling = json(rollingPath(files['manifest/dataset.json'])!);
    layers = (files['manifest/layers.json'] as { layers: ContractLayer[] }).layers; for (const l of layers) byId.set(l.id, l);
    want = JSON.parse(readFileSync(path.join(home, 'config/expected.json'), 'utf8')); version = json('manifest/dataset.json').version; want = expectedByVersion(want)[version] as Expected; if (!want) throw new Error(`expected.json has no block for dataset ${version}`);
    const s = path.join(home, 'config/study.json'); study = existsSync(s) ? JSON.parse(readFileSync(s, 'utf8')) : null;
    a = view();
    const out = path.resolve('work/real/samples.json');
    execFileSync(process.env.PYTHON ?? 'python3', ['-I', 'scripts/data/sample_rasterio.py', root, out], { stdio: 'inherit' });
    ref = JSON.parse(readFileSync(out, 'utf8'));
  });

  it('has the delivered number of layers, scenes and events', () => {
    const count = (k: keyof ContractLayer) => layers.reduce<Record<string, number>>((o, l) => { const v = String(l[k]); o[v] = (o[v] ?? 0) + 1; return o; }, {});
    expect(layers).toHaveLength(want.layers); expect(layers.filter((l) => l.values_url)).toHaveLength(want.values); expect(count('quality_status')).toEqual(want.quality); expect(count('variable')).toMatchObject(want.variables);
    expect(a.scenes).toHaveLength(want.observations); expect(Object.fromEntries(a.series.filter((s) => s.count).map((s) => [s.id, s.count]))).toEqual(want.series);
    expect(readEvents(json('meteorology/events.json'))!.events).toHaveLength(want.events);
  });
  it('offers every layer in one of the views', () => {
    const shown = new Set<string>();
    for (const s of Object.keys(want.series)) for (const l of view({ series: s, quality: 'all' }).manifest.layers) for (const e of Object.values(l.entries ?? {})) shown.add(e.id);
    const without = layers.filter((l) => !shown.has(l.id));
    expect(without.map((l) => l.id).sort()).toEqual([...a.empty].sort());
    for (const l of without) expect(l.statistics?.valid_pixel_count, l.id).toBe(0);
    console.log(`${shown.size} layers offered, ${without.length} held back because no pixel is valid`);
  });
  it('filters scenes by valid area without filling gaps', () => {
    expect(view({ quality: 'research' }).manifest.dates).toHaveLength(want.research); expect(view({ quality: 'strict' }).manifest.dates).toHaveLength(want.strict); expect(view({ quality: 'all' }).manifest.dates).toHaveLength(want.series.s2_monthly_v1);
    const empty = a.scenes.filter((s) => s.coverage === 0); expect(empty).toHaveLength(want.zeroValid);
    for (const series of Object.keys(want.series)) {
      const v = view({ series, quality: 'all' }), at = new Map(v.indices!.observations.map((o) => [o.date, o]));
      for (const s of empty.filter((x) => x.series === series)) {
        const o = at.get(s.date); expect([o?.ndvi ?? null, o?.ndmi ?? null, o?.nbr ?? null], s.id).toEqual([null, null, null]);
        const here = v.manifest.layers.filter((l) => l.entries?.[s.date] && l.group !== 'internal'); expect(here.filter((l) => !l.method).map((l) => l.id).sort(), s.id).toEqual(['scl', 'valid_mask']);
        // v1.1 has soil loss on such dates only where it was calculated from another export. The package says so, and the indices stay empty.
        for (const l of here.filter((x) => x.method)) { const e = byId.get(l.entries![s.date].id)!; expect(e.product_origin, e.id).toMatch(/^derived_extension/); expect(e.statistics_basin!.valid_pixel_count, e.id).toBeGreaterThan(0); expect(e.quality_notes, e.id).toBeTruthy(); }
      }
    }
  });
  it('keeps the series apart', () => { const m = new Set(view({ quality: 'all' }).scenes.filter((s) => s.series === 's2_early_april_v1').map((s) => s.id)); for (const d of view({ quality: 'all' }).scenes.filter((s) => s.series === 's2_monthly_v1')) expect(m.has(d.id)).toBe(false); });
  it('has no numeric lookup for picture layers', () => { for (const l of layers) expect(!l.values_url, l.id).toBe(want.pictureOnlyVariables.includes(l.variable)); });

  it('has the delivered roles and origins, and the primary version as default', () => {
    if (!want.roles) return;
    const count = (list: ContractLayer[], of: (l: ContractLayer) => unknown) => list.reduce<Record<string, number>>((o, l) => { const v = String(of(l)); o[v] = (o[v] ?? 0) + 1; return o; }, {}), named = layers.filter((l) => l.method);
    expect(count(named, (l) => l.method!.model_role)).toEqual(want.roles); expect(count(named.filter((l) => l.method!.model_role === 'primary'), (l) => l.product_origin)).toEqual(want.primaryOrigins);
    const main = a.methods.find((m) => m.id === a.view.method)!; expect(main).toMatchObject({ role: 'primary', source: 'package' }); expect(a.withheld).toEqual([]);
    // The private configuration does not change which version is shown.
    expect(adaptWebDataset(files, 'private', {}, null).view.method).toBe(main.id);
    for (const m of a.methods) for (const l of view({ method: m.id }).manifest.layers.filter((x) => x.method && x.group !== 'internal')) { const of = Object.values(l.entries!).map((e) => byId.get(e.id)!); expect(new Set(of.map((x) => `${x.method?.method_version}|${x.method?.model_role}|${x.series_id}`)).size, l.id).toBe(1); }
  });
  it('reproduces the primary series: C from NDVI, A = R × K × LS × C × P', async () => {
    const all = layers.filter((l) => l.method?.model_role === 'primary' && l.series_id), dates = [...new Set(all.map((l) => l.date!))].sort(); if (!all.length) return;
    const [K, LS, P] = await Promise.all(['rusle_k', 'rusle_ls', 'rusle_p'].map(grid)), pick = [0, 12, 30, 47, 60, 70, 77, dates.length - 1].map((i) => dates[Math.min(i, dates.length - 1)]);
    let cells = 0, off = 0;
    for (const day of new Set(pick)) {
      const of = (v: string) => all.find((l) => l.date === day && l.variable === v)!, ndvi = layers.find((l) => l.variable === 'NDVI' && l.date === day && l.series_id === 's2_monthly_v1')!, m = of('C').method!;
      const [C, F, D, N] = await Promise.all([of('C').id, of('A_fixed').id, of('A_dynamic').id, ndvi.id].map(grid)), rf = of('A_fixed').method!.r_value!, rd = of('A_dynamic').method!.r_value!;
      C.forEach((c, i) => {
        if (Number.isNaN(c)) return;
        const e = Math.min(m.c_max!, Math.max(m.c_floor!, Math.exp((-m.alpha! * N[i]) / (m.beta! - N[i])))), base = K[i] * LS[i] * P[i] * c;
        cells++; for (const [x, y] of [[c, e], [F[i], rf * base], [D[i], rd * base]]) if (!Number.isNaN(x) && !Number.isNaN(y) && Math.abs(x - y) > 1e-4 * Math.max(1, Math.abs(y))) off++;
      });
    }
    console.log(`${cells} cells on ${new Set(pick).size} dates recalculated, ${off} different`); expect(cells).toBeGreaterThan(100000); expect(off).toBe(0);
  }, 60000);
  it('keeps the two analysis sets apart', () => {
    if (!want.roles) return;
    const s = readAnalysisSets(json('statistics/c_factor_versions.json'))!; expect(s.sets.map((x) => x.id)).toEqual(['fixed', 'dynamic']); expect(s.sets.every((x) => x.pixels !== null)).toBe(true); expect(s.sets[0].pixels).not.toBe(s.sets[1].pixels);
  });

  it('never picks or mixes method versions on its own', () => {
    const primary = a.methods.filter((m) => m.role === 'primary');
    expect(a.view.method).toBe(primary.length === 1 ? primary[0].id : null);
    for (const l of a.manifest.layers.filter((x) => x.method && x.group !== 'internal')) for (const e of Object.values(l.entries!)) { const own = view({ method: l.method }).manifest.layers.find((x) => x.id === l.id)!; expect(own.method, e.id).toBe(l.method); }
    for (const m of a.methods) { const v = view({ method: m.id }).manifest.layers.find((l) => l.id === 'rusle_a')!; expect(v.method ?? m.id).toBe(m.id); }
    expect(a.methods.every((m) => m.source !== 'none')).toBe(true);
  });
  it('has the archived scenarios with one version, and three R types on three dates', () => {
    const f = json('statistics/rusle_scenarios.json'), id = scenarioMethod(f, layers, study), s = readScenarios(f, id)!; expect(id).not.toBeNull();
    expect(new Set(s.rows.filter((r) => /^A_(PRE|POST|AFTER)$/.test(r.variable)).map((r) => `${r.scenario}|${r.variable}`)).size).toBe(want.scenarios);
    const maps = a.manifest.layers.filter((l) => l.method === id && l.variable === 'A' && l.group !== 'internal'); expect(maps).toHaveLength(3); for (const l of maps) expect(Object.keys(l.entries!)).toEqual(['PRE', 'POST', 'AFTER'].map((k) => a.manifest.conditions[k as 'PRE']));
  });
  it('uses the weighted K, a uniform fixed R and P = 1', async () => {
    const k = a.manifest.layers.find((l) => l.id === 'k_factor')!; expect(Object.values(k.asset!.files).join()).not.toMatch(/coverage/i);
    expect(a.rFactor!.delivered!.find((r) => r.source === 'fixed844')!.uniform).toBe(true); expect(stats(await grid('rusle_p'))).toMatchObject({ min: 1, max: 1 });
  });
  it('reproduces A = R × K × LS × C × P and the index anomalies from the delivered rasters', async () => {
    const near = (x: Grid, y: (i: number) => number, tol: number) => { let n = 0; x.forEach((v, i) => { const e = y(i); if (Number.isNaN(v) || Number.isNaN(e)) return; n++; if (Math.abs(v - e) > tol * Math.max(1, Math.abs(e))) throw new Error(`cell ${i}: ${v} and ${e}`); }); return n; };
    const [K, LS, P] = await Promise.all(['rusle_k', 'rusle_ls', 'rusle_p'].map(grid));
    for (const c of ['pre', 'post', 'after']) {
      const [A, R, C] = await Promise.all([`rusle_a_fixed844_${c}`, 'rusle_r_fixed_844', `rusle_c_${c}`].map(grid));
      expect(near(A, (i) => R[i] * K[i] * LS[i] * C[i] * P[i], 1e-5)).toBeGreaterThan(20000);
    }
    const all = view({ quality: 'all' }).manifest.layers, file = (id: string, k: string) => all.find((l) => l.id === id)?.entries?.[k]?.id;
    for (const [d, i, b] of [['ndvi_anomaly', 'ndvi', 'ndvi_baseline'], ['ndmi_anomaly', 'ndmi', 'ndmi_baseline']]) for (const [date, e] of Object.entries(all.find((l) => l.id === d)!.entries!)) {
      const [x, y, z] = await Promise.all([grid(e.id), grid(file(i, date)!), grid(file(b, date.slice(5, 7))!)]); expect(near(x, (n) => y[n] - z[n], 1e-5), e.id).toBeGreaterThan(1000);
    }
  });

  it('returns the Rasterio value of every sampled pixel', async () => {
    const wrong: string[] = [], n: Record<string, number> = {};
    for (const s of ref.samples) {
      const c = cellAt(a.manifest.grid!, s.lon, s.lat), v = c && (await grid(s.id))[c.index], f = s.value === null ? NaN : Math.fround(s.value);
      if (!c || c.row !== s.row || c.col !== s.col || !Object.is(v, f)) wrong.push(`${s.kind} ${s.id} ${s.row},${s.col}`); else n[s.kind] = (n[s.kind] ?? 0) + 1;
    }
    console.log(`pixels equal to Rasterio: ${JSON.stringify(n)}, different: ${wrong.length}`);
    expect(wrong).toEqual([]); expect(new Set(ref.samples.map((s) => s.id)).size).toBe(want.values);
  });
  it('returns nothing outside the grid', () => { const [tl, , br] = a.manifest.grid!.corners; expect(cellAt(a.manifest.grid!, tl[0] - 1e-4, tl[1])).toBeNull(); expect(cellAt(a.manifest.grid!, br[0], br[1] - 1e-4)).toBeNull(); });
  it('has the same corners as the delivered pictures', () => { const g = a.manifest.grid!.corners, l = byId.get('basin_mask')!; g.forEach((c, i) => c.forEach((v, k) => expect(Math.abs(v - l.corners[i][k])).toBeLessThan(2e-3))); });
  it('agrees with Rasterio inside polygons', async () => {
    let n = 0;
    for (const p of ref.polygons) {
      const m = cellsInPolygon(a.manifest.grid!, p.ring), s = stats(await grid(p.id), (i) => m[i] === 1); expect(s === null, p.id).toBe(p.stats === null);
      if (s && p.stats) { n++; expect(s.n, p.id).toBe(p.stats.n); for (const k of ['mean', 'median', 'min', 'max', 'p95'] as const) expect(Math.abs(s[k] - p.stats[k]), `${p.id} ${k}`).toBeLessThanOrEqual(1e-6 * Math.max(1, Math.abs(p.stats[k]))); }
    }
    console.log(`polygons equal to Rasterio: ${n}`);
  });
  it('agrees with the delivered basin statistics', async () => {
    const mask = await grid('basin_mask'); let n = 0;
    for (const l of layers.filter((x) => x.values_url && x.statistics_basin?.mean != null)) {
      const v = await grid(l.id), s = stats(v, (i) => mask[i] === 1)!, b = l.statistics_basin as Record<string, number>; n++;
      expect(s.n, l.id).toBe(b.valid_pixel_count); for (const [k, d] of [['mean', 'mean'], ['median', 'median'], ['p95', 'p95']] as const) expect(Math.abs(s[k] - b[d]), `${l.id} ${k}`).toBeLessThanOrEqual(2e-5 * Math.max(1, Math.abs(b[d])));
    }
    console.log(`basin statistics equal to the package: ${n}`);
  });
  it('gives the stored value through the raster store of the pages', async () => {
    const store = new RasterStore(a.manifest, a.rFactor, () => Promise.reject(new Error('unused')), (p) => grid(a.values.get(p)!.id)), d = a.manifest.latestValid!;
    const l = a.manifest.layers.find((x) => x.id === 'ndvi')!; expect(await store.grid('ndvi', d)).toEqual(await grid(l.entries![d].id));
  });

  it('keeps missing rain as missing and does not shift the time', () => {
    const raw = json('meteorology/daily.json').data as { date: string; precip_mm: number | null }[], day = readDaily(json('meteorology/daily.json')); expect(day.map((x) => x.mm)).toEqual(raw.map((x) => x.precip_mm));
    expect(readEvents(json('meteorology/events.json'))!.events[0].start).toBe(json('meteorology/events.json').data[0].start_KST);
  });
  it('reads every forest type and severity class', () => {
    const g = readGroups([json('timeseries/severity.json'), json('timeseries/forest.json'), json('timeseries/terrain.json')], a.view)!; expect(g.groupings.forest.classes.length).toBeGreaterThanOrEqual(5); expect(g.groupings.severity.classes.length).toBeGreaterThanOrEqual(5);
    for (const l of ['forest_type_2024', 'burn_severity', 'landcover_lv2']) expect(byId.get(l)!.legend.classes!.length, l).toBeGreaterThan(3);
  });
  it('shows no server path', () => { for (const p of ['manifest/dataset.json', 'manifest/availability.json', 'metadata/methods.json', 'metadata/quality.json', 'metadata/version.json']) expect(JSON.stringify(withoutPaths(json(p))), p).not.toMatch(/"\/(home|data\d*|mnt|scratch|root)\//); });
});
