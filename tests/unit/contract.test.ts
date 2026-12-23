import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { adaptWebDataset, readAnalysisSets, readDaily, readEvents, readGroups, readScenarios, scenarioMethod } from '@/services/contract/adapter';
import { readLegend, unitText } from '@/services/contract/legend';
import { CORE_FILES, rollingPath, type ContractLayer, type CoreFiles, valueSpec } from '@/services/contract/types';
import { decodeValues, latticeOffset } from '@/services/contract/values';
import { withoutPaths } from '@/services/providers/webDatasetProvider';
import { GridCache } from '@/utils/gridCache';
import { RasterStore } from '@/utils/raster';
import { describe as stats } from '@/utils/stats';
import { byVersion, findPrivateFiles, sensitive, studyParameters } from '../../scripts/data/lib.mjs';
import { isLocalRequest } from '../../scripts/data/vite-private.mjs';
import { declareMethods, EARLY, makePackage, SCENES, STUDY, T, VERSIONS, W } from './makePackage.mjs';

type Files = Record<string, string | Buffer>;
const dir = mkdtempSync(path.join(tmpdir(), 'contract-')), home = path.join(dir, 'data_private'), good = path.join(dir, 'chuksancheon_web_dataset_private_v1.tar.gz');
let files: Files;
const script = (name: string, ...args: string[]) => {
  try { return { ok: true, out: execFileSync('node', [`scripts/data/${name}.mjs`, ...args], { env: { ...process.env, PRIVATE_DATA_DIR: home }, encoding: 'utf8', stdio: 'pipe' }) }; } catch (e) { const x = e as { stdout: string; stderr: string }; return { ok: false, out: x.stdout + x.stderr }; }
};
const json = (p: string, from = files) => (from[p] ? JSON.parse(String(from[p])) : null);
const core = (from = files) => ({ ...Object.fromEntries(CORE_FILES.map((p) => [p, json(p, from)])), rolling: json(rollingPath(json('manifest/dataset.json', from))!, from) }) as CoreFiles;
const edit = (f: Files, p: string, change: (d: never) => void) => { const d = JSON.parse(String(f[p])); change(d as never); f[p] = JSON.stringify(d); };
const adapt = (want = {}, study: typeof STUDY | null = STUDY, from = files) => adaptWebDataset(core(from), 'private', want, study);
const OLD = VERSIONS[0].id, NEW = VERSIONS[1].id;
beforeAll(async () => { files = await makePackage(good); });
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe('data:import', () => {
  it('installs a valid package and verifies every file', () => {
    const r = script('import', good);
    expect(r.out).toContain('valid'); expect(r.ok).toBe(true); expect(r.out).toContain(`${Object.keys(files).length - 1} verified by SHA-256`);
    expect(existsSync(path.join(home, 'web_dataset/manifest/layers.json'))).toBe(true); expect(script('validate').ok).toBe(true);
  });
  it('keeps the installed package when a new one is broken', async () => {
    const bad = path.join(dir, 'bad.tar.gz');
    await makePackage(bad, (f) => { delete f['layers/static/slope.tif']; edit(f, 'manifest/observations.json', (d: { observations: unknown[] }) => { d.observations.pop(); }); });
    const r = script('import', bad);
    expect(r.ok).toBe(false); expect(r.out).toContain('values_url not found'); expect(r.out).toContain('scene records: the package declares');
    expect(script('validate').ok).toBe(true);
  });
  it('refuses a file that differs from its SHA-256', async () => {
    const bad = path.join(dir, 'changed.tar.gz');
    await makePackage(bad, (f) => { f.SHA256SUMS = `${'0'.repeat(64)}  layers/static/slope.tif`; });
    const r = script('import', bad); expect(r.ok).toBe(false); expect(r.out).toContain('slope.tif: SHA-256 differs');
  });
  it('refuses an archive that differs from the delivered SHA256SUMS', () => {
    const box = path.join(dir, 'delivery'); mkdirSync(box); cpSync(good, path.join(box, 'web_dataset.tar.gz')); writeFileSync(path.join(box, 'SHA256SUMS'), `${'0'.repeat(64)}  web_dataset.tar.gz\n`);
    const r = script('import', path.join(box, 'web_dataset.tar.gz')); expect(r.ok).toBe(false); expect(r.out).toContain('Nothing was imported');
  });
  it('connects a whole delivery and never replaces the study configuration', async () => {
    const box = path.join(dir, 'whole'), { zipSync, strToU8 } = await import('fflate'); mkdirSync(box); cpSync(good, path.join(box, 'web_dataset.tar.gz')); writeFileSync(path.join(box, 'study.json'), '{"a":1}');
    writeFileSync(path.join(box, 'data_contract_v1.zip'), zipSync({ 'schemas/version.schema.json': strToU8('{"type":"object"}') }));
    expect(script('connect', box).ok).toBe(true); const own = path.join(home, 'config/study.json'); expect(readFileSync(own, 'utf8')).toBe('{"a":1}');
    writeFileSync(own, '{"b":2}'); expect(script('connect', box).ok).toBe(true); expect(readFileSync(own, 'utf8')).toBe('{"b":2}');
    rmSync(path.join(home, 'config'), { recursive: true }); rmSync(path.join(home, 'contract'), { recursive: true });
  });
  it('rejects a wrong value CRS, NoData = 0 and an unknown role', async () => {
    const bad = path.join(dir, 'crs.tar.gz');
    await makePackage(bad, (f) => edit(f, 'manifest/layers.json', (m: { layers: ContractLayer[] }) => { m.layers[0].original_crs = 'EPSG:5179'; m.layers[1].nodata = 0; m.layers[2].model_role = 'best'; }));
    const { out } = script('import', bad);
    expect(out).toContain('EPSG:5179'); expect(out).toContain('nodata = 0'); expect(out).toContain('unknown model_role best');
  });
  it('refuses paths that leave the import folder', async () => {
    const { zipSync, strToU8 } = await import('fflate'), z = path.join(dir, 'evil.zip');
    writeFileSync(z, zipSync({ '../../evil.json': strToU8('{}') }));
    expect(script('import', z).out).toContain('Refused'); expect(existsSync(path.join(dir, 'evil.json'))).toBe(false);
  });
  it('lets a delivered contract replace the provisional schemas', async () => {
    const { zipSync, strToU8 } = await import('fflate'), z = path.join(dir, 'data_contract_v1.zip');
    writeFileSync(z, zipSync({ 'schemas/version.schema.json': strToU8(JSON.stringify({ type: 'object', required: ['release_name'] })) }));
    expect(script('import', z).ok).toBe(true);
    const r = script('validate');
    expect(r.ok).toBe(false); expect(r.out).toContain("release_name"); expect(r.out).toContain('delivered contract');
    rmSync(path.join(home, 'contract'), { recursive: true });
  });
  it('does not publish without approval', () => { const r = script('publish'); expect(r.ok).toBe(false); expect(r.out).toContain('productionApproved is false'); });
});

describe('adapter', () => {
  const layerOf = (a: ReturnType<typeof adapt>, id: string) => a.manifest.layers.find((l) => l.id === id)!;
  it('maps the package to the model the pages use', () => {
    const a = adapt();
    expect(a.issues).toEqual([]); expect(a.synthetic).toBe(true); expect(a.manifest.latestValid).toBe(SCENES.at(-1)![0]);
    expect(layerOf(a, 'ndvi').colors).toHaveLength(33); expect(layerOf(a, 'burn_severity').classes).toHaveLength(5); expect(layerOf(a, 'true_color').asset!.files).toEqual({});
    expect(Object.keys(layerOf(a, 'ndvi_baseline').asset!.files)).toHaveLength(12); expect(layerOf(a, 'nbr_anomaly').unavailableReason).toContain('no NBR baseline');
    expect(a.rFactor!.fixed!.value).toBe(4000); expect(a.rFactor!.fixedCheck).toBe(3999.5); expect(a.rFactor!.windowDays).toBe(90);
  });
  it('keeps every scene in the list and filters only what is shown', () => {
    const dates = (quality: string) => adapt({ quality }).manifest.dates.map((d) => d.date), pass = (min: number) => SCENES.filter(([, v]) => v >= min).map(([d]) => d);
    expect(dates('research')).toEqual(pass(0.7)); expect(dates('strict')).toEqual(pass(0.85)); expect(dates('all')).toHaveLength(SCENES.length); expect(adapt({ quality: 'strict' }).scenes).toHaveLength(SCENES.length + EARLY.length);
  });
  it('gives a scene without valid pixels no index, no zero and no earlier value', () => {
    const a = adapt({ quality: 'all' }), empty = SCENES.find(([, v]) => v === 0)![0], o = a.indices!.observations.find((x) => x.date === empty)!;
    expect([o.ndvi, o.ndmi, o.nbr]).toEqual([null, null, null]); expect(a.manifest.layers.filter((l) => l.entries?.[empty]).map((l) => l.id).sort()).toEqual(['scl', 'valid_mask']); expect(a.empty).toEqual([`dndvi_${empty.replaceAll('-', '')}`]);
  });
  it('keeps the early April series apart, even on the same day', () => {
    const month = adapt(), april = adapt({ series: 's2_early_april_v1' });
    expect(april.manifest.dates.map((d) => d.date)).toEqual(EARLY.map(([d]) => d)); expect(layerOf(month, 'ndvi').entries!['2025-04-08'].id).toBe('s2_ndvi_20250408'); expect(layerOf(april, 'ndvi').entries!['2025-04-08'].id).toBe('s2_ndvi_early_20250408');
  });
  it('reads GeoTIFF values, 16-bit classes and NoData', async () => {
    const a = adapt(), store = new RasterStore(a.manifest, a.rFactor, () => Promise.reject(new Error('unused')), (p) => { const b = files[p] as Buffer; return decodeValues(new Uint8Array(b).buffer, valueSpec(a.values.get(p)!), a.manifest.grid!); });
    const [dem, cover, sev] = await Promise.all(['dem', 'land_cover', 'burn_severity'].map((id) => store.grid(id, 'static'))), i = 25 * W + 30;
    expect(dem[i]).toBe(340); expect(cover[0]).toBe(310); expect(sev[0]).toBeNaN(); expect(dem[0]).toBe(100); expect((await store.inBasin('dem', 'static'))[0]).toBeNaN();
  });
  it('refuses a file that contradicts layers.json', async () => {
    const l = json('manifest/layers.json').layers.find((x: ContractLayer) => x.id === 'dem_20m') as ContractLayer, g = adapt().manifest.grid!, buf = new Uint8Array(files[l.values_url!] as Buffer).buffer;
    await expect(decodeValues(buf, { ...valueSpec(l), nodata: 0 }, g)).rejects.toThrow('NoData'); await expect(decodeValues(buf, { ...valueSpec(l), width: 9 }, g)).rejects.toThrow('layers.json says'); await expect(decodeValues(buf, { ...valueSpec(l), transform: [20, 0, T[2] + 7, 0, -20, T[5]] }, g)).rejects.toThrow('transform');
    expect(latticeOffset({ transform: [20, 0, T[2] + 40, 0, -20, T[5] - 20] }, { transform: T })).toEqual([1, 2]); expect(latticeOffset({ transform: [20, 0, T[2] + 7, 0, -20, T[5]] }, { transform: T })).toBeNull();
  });
  it('keeps missing rain missing, times unshifted and marks groups', () => {
    const d = readDaily(json('meteorology/daily.json')); expect(d[10].mm).toBeNull(); expect(d[0].mm).toBe(12);
    expect(readEvents(json('meteorology/events.json'))!.events[0]).toMatchObject({ start: '2025-07-01T03:10', durationH: 6.5, erosive: true });
    const g = readGroups([json('timeseries/severity.json'), json('timeseries/forest.json')], { series: 's2_monthly_v1', quality: 'research' })!; expect(g.dates).not.toContain('2025-06-10'); expect(g.groupings.forest.classes.map((c) => c.id)).toEqual([0, 1, 2]);
  });
  it('normalises units and log legends', () => {
    expect(['t ha-1 yr-1', 'MJ mm ha-1 h-1', 't ha-1 (90 d, conditional)', 'degree', 'index', '-'].map(unitText)).toEqual(['t ha⁻¹ yr⁻¹', 'MJ mm ha⁻¹ h⁻¹', 't ha⁻¹ / 90 d', '°', '–', '–']);
    const l = readLegend({ type: 'continuous', scale: 'log', stops: [{ value: 1, color: '#000000' }, { value: 10, color: '#808080' }, { value: 100, color: '#ffffff' }] }); expect(l.scale).toBe('log'); expect(l.colors![16]).toBe('#808080');
  });
  it('hides server paths', () => { const t = JSON.stringify(withoutPaths(json('metadata/methods.json'))); expect(t).toContain('path removed'); expect(t).not.toContain('/data1'); });
});

describe('method versions', () => {
  const erosion = (a: ReturnType<typeof adapt>) => a.manifest.layers.filter((l) => l.method && l.group !== 'internal'), aliasOf = (a: ReturnType<typeof adapt>) => a.manifest.layers.find((l) => l.id === 'rusle_a')!;
  const v11 = async (roles: Record<string, string>, more: (f: Files) => void = () => undefined) => { const f = await makePackage(path.join(dir, 'v11.tar.gz'), (x) => { declareMethods(x, roles); more(x); }); return f; };
  it('selects no default while no version is primary', () => {
    const a = adapt(); expect(a.methods.map((m) => [m.id, m.role, m.source])).toEqual([[OLD, 'legacy', 'study-config'], [NEW, 'unresolved', 'study-config']]);
    expect(a.view.method).toBeNull(); expect(aliasOf(a).asset).toBeUndefined(); expect(aliasOf(a).unavailableReason).toContain('has not been confirmed');
  });
  it('takes version, role and coefficients from a v1.1 package before the study configuration', async () => {
    const a = adapt({}, STUDY, await v11({ [OLD]: 'sensitivity', [NEW]: 'primary' }));
    expect(a.methods.map((m) => [m.id, m.role, m.source])).toEqual([[NEW, 'primary', 'package'], [OLD, 'sensitivity', 'package']]); expect(a.view.method).toBe(NEW); expect(aliasOf(a).method).toBe(NEW);
    expect(a.methods[0]).toMatchObject({ alpha: VERSIONS[1].alpha, beta: VERSIONS[1].beta, cFloor: VERSIONS[1].c_floor });
  });
  it('does not rank by quality_status', async () => {
    // The new version is delivered as alternative_version and is still the primary one.
    const f = await v11({ [OLD]: 'legacy', [NEW]: 'primary' }), a = adapt({}, null, f), l = erosion(a).find((x) => x.method === NEW)!;
    expect(Object.values(l.entries!).every((e) => e.quality === 'alternative_version')).toBe(true); expect(a.view.method).toBe(NEW);
    const plain = adapt({}, null); expect(plain.methods.map((m) => [m.id, m.role])).toEqual([['unspecified', 'unresolved']]); expect(plain.view.method).toBeNull();
  });
  it('has no default when two versions claim to be primary', async () => expect(adapt({}, STUDY, await v11({ [OLD]: 'primary', [NEW]: 'primary' })).view.method).toBeNull());
  it('reports layers of one version that disagree', async () => {
    const f = await v11({ [OLD]: 'legacy', [NEW]: 'primary' }, (x) => edit(x, 'manifest/layers.json', (m: { layers: ContractLayer[] }) => { m.layers.filter((l) => l.method_version === NEW)[0].alpha = 7; })), a = adapt({}, STUDY, f);
    expect(a.issues[0]).toContain('disagree on alpha'); expect(a.methods.find((m) => m.id === NEW)).toMatchObject({ role: 'unresolved', alpha: null }); expect(a.view.method).toBeNull();
  });
  it('never puts two versions into one layer or series', () => {
    const own = (id: string) => (json('manifest/layers.json').layers as ContractLayer[]).find((l) => l.id === id)!;
    for (const l of erosion(adapt())) for (const e of Object.values(l.entries!)) expect(VERSIONS.find((v) => v.match.some((p) => own(e.id).id.startsWith(p.replace('*', ''))))!.id, e.id).toBe(l.method);
    expect(aliasOf(adapt({ method: OLD })).method).toBe(OLD); expect(aliasOf(adapt({ method: NEW })).method).toBe(NEW);
  });
  it('gives the scenario table to the version it was calculated with', () => { const f = json('statistics/rusle_scenarios.json'); expect(scenarioMethod(f, json('manifest/layers.json').layers, STUDY)).toBe(OLD); expect(readScenarios(f, OLD)!.rows.filter((r) => r.group === 'all')).toHaveLength(9); });
  it('leaves indices alone when the version changes', () => { const pick = (m?: string) => adapt({ method: m }).manifest.layers.filter((l) => ['ndvi', 'ndmi', 'nbr'].includes(l.id)); expect(pick(OLD)).toEqual(pick(NEW)); });
  it('reproduces the delivered soil loss from its factors', async () => {
    const a = adapt({ method: OLD }), all = json('manifest/layers.json').layers as ContractLayer[], g = (id: string) => { const l = all.find((x) => x.id === id)!; return decodeValues(new Uint8Array(files[l.values_url!] as Buffer).buffer, valueSpec(l), a.manifest.grid!); };
    const [A, R, K, LS, C] = await Promise.all(['rusle_a_fixed844_post', 'rusle_r_fixed_844', 'rusle_k', 'rusle_ls', 'rusle_c_post'].map(g)); let n = 0;
    A.forEach((v, i) => { if (Number.isNaN(v)) return; n++; expect(Math.abs((R[i] * K[i] * LS[i] * C[i]) / v - 1)).toBeLessThan(1e-5); }); expect(n).toBeGreaterThan(1000); expect(stats(A)!.min).toBeGreaterThan(0);
  });
});

describe('contract v1.1', () => {
  let f: Files; const pack = path.join(dir, 'chuksancheon_web_dataset_private_v1_1.tar.gz'), at = (want = {}, study: typeof STUDY | null = STUDY) => adapt(want, study, f), results = (a: ReturnType<typeof adapt>, id: string) => a.manifest.layers.filter((l) => l.method === id && l.group !== 'internal' && l.variable !== 'C'), dates = (l: { entries?: object }) => Object.keys(l.entries!);
  beforeAll(async () => { f = await makePackage(pack, undefined, 'v1.1'); });
  it('selects the primary version from the method object, whatever the study configuration says', () => {
    for (const study of [STUDY, null]) { const a = at({}, study); expect(a.issues).toEqual([]); expect(a.view.method).toBe(NEW); expect(a.methods.map((m) => [m.version, m.role, m.source])).toEqual([[NEW, 'primary', 'package'], [OLD, 'legacy', 'package'], [NEW, 'sensitivity', 'package']]); }
    expect(at().manifest.fireDate).toBe('2025-03-25');
  });
  it('keeps the recalculation apart although its coefficients are those of the primary version', () => {
    const a = at(), s = a.methods.find((m) => m.role === 'sensitivity')!; expect(s.id).not.toBe(NEW); expect(s.alpha).toBe(a.methods[0].alpha);
    expect(results(a, s.id)).toHaveLength(3); for (const l of a.manifest.layers.filter((x) => x.method)) expect(new Set(Object.values(l.entries!).map((e) => e.series)).size, l.id).toBe(1);
  });
  it('fills the pages from the monthly series and leaves single dates apart', () => {
    const a = at(), main = a.manifest.layers.find((l) => l.id === 'rusle_a')!, all = results(a, NEW), used = SCENES.filter(([, v]) => v >= 0.7).map(([d]) => d);
    expect(dates(main)).toEqual(used); expect(main.rSource).toBe('dynamic844'); expect(main.unit).toBe('t ha⁻¹ / 90 d'); expect(all.map((l) => [l.variable, dates(l).length]).sort()).toEqual([['A', 3], ['A_dynamic', used.length], ['A_fixed', used.length]]); expect(all.find((l) => l.variable === 'A')!.title.en).toContain('(PRE, POST, AFTER)');
    expect(Object.values(all.find((l) => l.variable === 'A_fixed')!.entries!)[0].r).toBe(4000);
  });
  it('tells reproduced results from extensions, apart from quality and role', () => {
    const e = at().manifest.layers.find((l) => l.id === 'rusle_a')!.entries!; expect(e['2024-07-10'].origin).toBe('derived_extension_v1_1'); expect(e['2025-09-05'].origin).toBe('existing_reconstructed'); expect(e['2024-07-10'].quality).toBe(e['2025-09-05'].quality); expect(e['2025-09-05'].processed).toBe('2026-12-01');
  });
  it('holds back results with an unconfirmed method', async () => {
    const g = await makePackage(path.join(dir, 'open.tar.gz'), (x) => edit(x, 'manifest/layers.json', (m: { layers: ContractLayer[] }) => { m.layers.find((l) => l.id === 'rusle_c_primary_20240710')!.method!.model_role = 'unresolved'; }), 'v1.1'), a = adapt({}, null, g);
    expect(a.withheld).toEqual(['rusle_c_primary_20240710']); expect(a.view.method).toBe(NEW); expect(a.manifest.layers.find((l) => l.id === 'c_factor')!.entries!['2024-07-10']).toBeUndefined();
  });
  it('keeps the two analysis sets apart', () => { const s = readAnalysisSets(json('statistics/c_factor_versions.json', f))!; expect(s.sets.map((x) => [x.id, x.pixels])).toEqual([['fixed', 111], ['dynamic', 222]]); expect(s.sets[1].rows[0]).toMatchObject({ r: 1300, fixed: 20, dynamic: 8 }); expect(readAnalysisSets(null)).toBeNull(); });
  it('gives the scenario table to the legacy version', () => expect(scenarioMethod(json('statistics/rusle_scenarios.json', f), json('manifest/layers.json', f).layers, null)).toBe(OLD));
  it('refuses a series that mixes method versions', async () => {
    const bad = path.join(dir, 'mixed.tar.gz'); await makePackage(bad, (x) => edit(x, 'manifest/layers.json', (m: { layers: ContractLayer[] }) => { m.layers.find((l) => l.id === 'rusle_c_primary_20240710')!.method!.model_role = 'legacy'; }), 'v1.1');
    expect(script('import', bad).out).toContain('mixes method versions');
  });
  it('imports v1.1 with its own digest list over v1, and goes back', () => {
    const box = path.join(dir, 'delivery11'), cfg = path.join(home, 'config'), version = () => JSON.parse(readFileSync(path.join(home, 'web_dataset/manifest/dataset.json'), 'utf8')).version; mkdirSync(box); mkdirSync(cfg, { recursive: true });
    const sha = (p: string) => createHash('sha256').update(readFileSync(p)).digest('hex'), name = path.basename(pack);
    cpSync(pack, path.join(box, name)); cpSync(good, path.join(box, path.basename(good))); writeFileSync(path.join(box, 'SHA256SUMS'), `${sha(good)}  ${path.basename(good)}\n`); writeFileSync(path.join(box, 'SHA256SUMS_v1_1'), `${sha(pack)}  ${name}\n`);
    expect(script('import', path.join(box, path.basename(good))).out).toContain('matches SHA256SUMS\n'); expect(version()).toBe('v1');
    // The installed expected.json has the old form. It keeps its v1 counts and gains those of v1.1.
    const n = json('manifest/layers.json', f).layers.length; writeFileSync(path.join(cfg, 'expected.json'), '{"layers":1}'); writeFileSync(path.join(cfg, 'study.json'), JSON.stringify(STUDY)); writeFileSync(path.join(box, 'expected.json'), JSON.stringify({ v1: { layers: 2 }, 'v1.1': { layers: n } }));
    const r = script('connect', box); expect(r.ok, r.out).toBe(true); expect(r.out).toContain('matches SHA256SUMS_v1_1'); expect(r.out).toContain('the package names their method. The package is used'); expect(r.out).toContain('dataset v1.1 was compared'); expect(r.out).not.toContain('expected.json gives'); expect(version()).toBe('v1.1');
    expect(JSON.parse(readFileSync(path.join(cfg, 'expected.json'), 'utf8'))).toEqual({ v1: { layers: 1 }, 'v1.1': { layers: n } }); expect(JSON.parse(readFileSync(path.join(cfg, 'study.json'), 'utf8'))).toEqual(STUDY);
    expect(script('rollback').out).toContain(path.basename(good)); expect(version()).toBe('v1'); expect(script('validate').ok).toBe(true); expect(script('rollback').ok).toBe(true); expect(version()).toBe('v1.1');
    writeFileSync(path.join(box, 'SHA256SUMS_v1_1'), `${'0'.repeat(64)}  ${name}\n`); expect(script('connect', box).ok).toBe(false); expect(version()).toBe('v1.1');
    rmSync(cfg, { recursive: true });
  });
  it('picks the newest version by number', () => { expect(['x_v1_10.zip', 'x_v1.zip', 'x_v1_9.zip', 'x_v1_1.zip'].sort(byVersion)).toEqual(['x_v1.zip', 'x_v1_1.zip', 'x_v1_9.zip', 'x_v1_10.zip']); });
});

describe('grid cache', () => {
  const grid = (n: number) => new Float32Array(n);
  it('downloads once for simultaneous requests and stops only when nobody waits', async () => {
    const c = new GridCache(); let calls = 0, stopped = false; const load = (s: AbortSignal) => { calls++; s.addEventListener('abort', () => { stopped = true; }); return new Promise<Float32Array>((ok, no) => { const t = setTimeout(() => ok(grid(4)), 30); s.addEventListener('abort', () => { clearTimeout(t); no(new DOMException('x', 'AbortError')); }); }); };
    const one = new AbortController(), a = c.get('k', load, one.signal), b = c.get('k', load); one.abort(); await a; expect((await b).length).toBe(4); expect(calls).toBe(1); expect(stopped).toBe(false);
    const two = new AbortController(), d = c.get('z', load, two.signal); two.abort(); await expect(d).rejects.toThrow(); expect(stopped).toBe(true);
  });
});

describe('private data stays private', () => {
  it('serves localhost only', () => {
    expect(isLocalRequest('127.0.0.1', 'localhost:5173')).toBe(true); expect(isLocalRequest('::1', '[::1]:5173')).toBe(true);
    expect(isLocalRequest('192.168.0.7', 'localhost:5173')).toBe(false); expect(isLocalRequest('127.0.0.1', 'evil.example')).toBe(false); expect(isLocalRequest('127.0.0.1', 'localhost.evil.example')).toBe(false);
  });
  it('answers over HTTP only inside the package', async () => {
    script('import', good);
    process.env.PRIVATE_DATA_DIR = home;
    const { privateData } = await import('../../scripts/data/vite-private.mjs'), use: ((q: unknown, s: unknown, n: () => void) => void)[] = [], plugin = privateData() as unknown as { configResolved: (c: object) => void; configureServer: (s: object) => void };
    plugin.configResolved({ base: '/b/' }); plugin.configureServer({ middlewares: { use: (f: never) => use.push(f) } });
    writeFileSync(path.join(home, 'secret.txt'), 'x');
    const srv = createServer((q, s) => use[0](q, s, () => { s.statusCode = 418; s.end(); })); await new Promise<void>((ok) => srv.listen(0, '127.0.0.1', ok));
    const port = (srv.address() as { port: number }).port, get = async (p: string, h: Record<string, string> = {}) => (await fetch(`http://127.0.0.1:${port}${p}`, { headers: h })).status;
    expect(await get('/b/private-data/manifest/dataset.json')).toBe(200); expect(await get('/b/private-data/..%2Fsecret.txt')).toBe(404); expect(await get('/b/private-data/missing.json')).toBe(404); expect(await (await fetch(`http://127.0.0.1:${port}/b/private-data/study-config.json`)).json()).toBeNull();
    mkdirSync(path.join(home, 'config'), { recursive: true }); writeFileSync(path.join(home, 'config/study.json'), '{}'); expect(await get('/b/private-data/study-config.json')).toBe(200); expect(await get('/b/other')).toBe(418);
    expect(await get('/b/private-data/manifest/dataset.json', { 'sec-fetch-site': 'cross-site' })).toBe(403);
    srv.close(); delete process.env.PRIVATE_DATA_DIR;
  });
  it('finds WF positions and microbial data', () => {
    expect(sensitive([{ id: 'WF3', lon: 129.4, lat: 36.5 }])).toHaveLength(2); expect(sensitive({ type: 'Feature', properties: { name: 'WF-10' }, geometry: { type: 'Point', coordinates: [129, 36] } })).toHaveLength(1);
    expect(sensitive({ WF1: { easting: 1 } })).toHaveLength(1); expect(sensitive({ bacteria_shannon: 5 })).toHaveLength(1); expect(sensitive({ corners: [[129, 36]], features: [{ geometry: { coordinates: [1, 2] } }] })).toEqual([]);
  });
  it('finds study parameters in published JSON', () => {
    const no = { methodParameters: false, fixedR: false }, d = { c_factor: { parameters: { alpha: 1 } }, dnbr_offset: 0.1, fixed_r: { value: 1 }, rows: [{ a_fixed_mean: 2, a_mean: 3 }] };
    expect(studyParameters(d, no)).toHaveLength(4); expect(studyParameters(d, { methodParameters: true, fixedR: true })).toEqual([]);
    expect(studyParameters({ layers: [{ offset: 0, scale: 1, alpha: null }] }, no)).toEqual([]);
    expect(studyParameters({ layers: [{ id: 'rusle_a_90d_x', c_floor: 0.1, R_90_observed: 3 }] }, no)).toHaveLength(3);
    expect(studyParameters([{ unit: 't ha-1 per 90 d' }, { series_id: 'x_a1p6_v1' }, { method: { any: 1 } }, { r_value: 4000 }, { id: 'rusle_a_fixed844_pre', provenance_id: 'a1b2' }], no)).toHaveLength(4);
  });
  it('keeps parameters out of the public configuration', () => {
    const j = (p: string) => JSON.parse(readFileSync(p, 'utf8'));
    expect(j('config/methods.json').c_factor.parameters).toBeNull(); expect(j('config/methods.json').r_factor.parameters).toBeNull(); expect(j('config/qaqc.json').dnbr.offset).toBeNull(); expect(j('config/fixed_r.json').value).toBeNull();
    expect(j('config/demo/study.json').synthetic).toBe(true);
    for (const v of j('config/study.example.json').method_versions) for (const k of ['alpha', 'beta', 'c_floor', 'c_max']) expect(v[k]).toBeNull();
  });
  it('detects a private file in a build output', () => {
    const dist = path.join(dir, 'dist'), no = { productionApproved: false, publishVariables: [], numericValues: false }, yes = { productionApproved: true, publishVariables: ['NDVI'], numericValues: false };
    mkdirSync(path.join(dist, 'assets'), { recursive: true }); writeFileSync(path.join(dist, 'assets/a.js'), 'const a = "nothing private here at all, really";');
    expect(findPrivateFiles(dist, [home], no)).toEqual([]);
    cpSync(path.join(home, 'web_dataset/manifest/layers.json'), path.join(dist, 'assets/renamed.txt'));
    expect(findPrivateFiles(dist, [home], no)[0]).toContain('copy of'); rmSync(path.join(dist, 'assets/renamed.txt'));
    cpSync(path.join(home, 'web_dataset'), path.join(dist, 'data/production/web_dataset'), { recursive: true });
    expect(findPrivateFiles(dist, [home], no).length).toBeGreaterThan(10);
    const left = findPrivateFiles(dist, [home], yes);
    expect(left.some((m) => m.includes('s2_ndvi_20250314.png'))).toBe(false); expect(left.some((m) => m.includes('s2_ndvi_20250314.tif'))).toBe(true); expect(left.some((m) => m.includes('rusle_a'))).toBe(true);
  });
  it('ignores the private folders in git', () => {
    for (const p of ['data_private/web_dataset/manifest/layers.json', 'data_private/contract/a.json', 'work/x']) expect(execFileSync('git', ['check-ignore', p], { encoding: 'utf8' }).trim()).toBe(p);
    expect(execFileSync('git', ['ls-files', 'data_private', 'work'], { encoding: 'utf8' })).toBe(''); expect(readFileSync('.gitignore', 'utf8')).toContain('data_private/');
  });
  it('publishes approved layers without coefficients, remarks or the window length', () => {
    // The script reads config/publication.json, so it runs in a small copy of the repository.
    const box = path.join(dir, 'repo'); for (const p of ['config', 'contract', 'scripts']) cpSync(p, path.join(box, p), { recursive: true }); symlinkSync(path.resolve('node_modules'), path.join(box, 'node_modules'));
    const cfg = path.join(box, 'config/publication.json'), run = (vars: string[]) => { writeFileSync(cfg, JSON.stringify({ ...JSON.parse(readFileSync('config/publication.json', 'utf8')), productionApproved: true, publishVariables: vars })); try { execFileSync('node', ['scripts/data/publish.mjs'], { cwd: box, env: { ...process.env, PRIVATE_DATA_DIR: home }, encoding: 'utf8', stdio: 'pipe' }); return ''; } catch (e) { return String((e as { stderr: string }).stderr); } };
    script('import', good); expect(run(['NDVI', 'A'])).toBe(''); const root = path.join(box, 'public/data', 'production', 'web_dataset'), list = readFileSync(path.join(root, 'manifest/layers.json'), 'utf8');
    expect(JSON.parse(list).layers.length).toBeGreaterThan(5); for (const t of ['alpha', 'c_floor', 'quality_notes', '_observed', '.tif"']) expect(list.includes(t), t).toBe(false); expect(readFileSync(path.join(root, 'manifest/dataset.json'), 'utf8')).not.toContain('rolling'); expect(readdirSync(root)).not.toContain('sites');
    expect(run(['A_dynamic_90d'])).toContain('length of the R window');
  });
});
