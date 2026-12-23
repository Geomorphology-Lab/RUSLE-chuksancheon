import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { adaptWebDataset } from '@/services/contract/adapter';
import { layerIdFor, numOf, percent, rowsOf } from '@/services/contract/fields';
import { readLegend, unitText } from '@/services/contract/legend';
import { CONTRACT_PATHS, type ContractFiles, type ContractLayer } from '@/services/contract/types';
import { readNpy, readValues, toAffine } from '@/services/contract/values';
import { RasterStore } from '@/utils/raster';
import { findPrivateFiles, sensitive, studyParameters } from '../../scripts/data/lib.mjs';
import { isLocalRequest } from '../../scripts/data/vite-private.mjs';
import { DATES, H, makePackage, T, W } from './makePackage.mjs';

const dir = mkdtempSync(path.join(tmpdir(), 'contract-')), home = path.join(dir, 'data_private'), good = path.join(dir, 'chuksancheon_web_dataset_private_v1.tar.gz');
let files: Record<string, string | Buffer>;
const script = (name: string, ...args: string[]) => {
  try { return { ok: true, out: execFileSync('node', [`scripts/data/${name}.mjs`, ...args], { env: { ...process.env, PRIVATE_DATA_DIR: home }, encoding: 'utf8', stdio: 'pipe' }) }; } catch (e) { const x = e as { stdout: string; stderr: string }; return { ok: false, out: x.stdout + x.stderr }; }
};
const contract = () => Object.fromEntries(CONTRACT_PATHS.map((p) => [p, files[p] ? JSON.parse(String(files[p])) : null])) as ContractFiles;
beforeAll(async () => { files = await makePackage(good); });
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe('data:import', () => {
  it('installs a valid package and validates it', () => {
    const r = script('import', good);
    expect(r.out).toContain('valid'); expect(r.ok).toBe(true);
    expect(existsSync(path.join(home, 'web_dataset/manifest/layers.json'))).toBe(true);
    expect(script('validate').ok).toBe(true);
  });
  it('keeps the installed package when a new one is broken', async () => {
    const bad = path.join(dir, 'bad.tar.gz');
    await makePackage(bad, (f) => { delete f['layers/static/slope.bin']; f['layers/static/k_factor.bin'] = Buffer.alloc(8); });
    const r = script('import', bad);
    expect(r.ok).toBe(false); expect(r.out).toContain('values_url not found'); expect(r.out).toContain('8 bytes');
    expect(script('validate').ok).toBe(true);
  });
  it('rejects a wrong value CRS and NoData = 0', async () => {
    const bad = path.join(dir, 'crs.tar.gz');
    await makePackage(bad, (f) => { const m = JSON.parse(String(f['manifest/layers.json'])); m.layers[0].original_crs = 'EPSG:5179'; m.layers[1].nodata = 0; f['manifest/layers.json'] = JSON.stringify(m); });
    const { out } = script('import', bad);
    expect(out).toContain('EPSG:5179'); expect(out).toContain('nodata = 0');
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
  it('maps the package to the model the pages use', () => {
    const a = adaptWebDataset(contract(), 'private'), id = (x: string) => a.manifest.layers.find((l) => l.id === x)!;
    expect(a.issues).toEqual([]); expect(a.synthetic).toBe(true);
    expect(a.manifest.dates.map((d) => d.date)).toEqual(DATES); expect(a.manifest.latestValid).toBe(DATES[3]);
    expect(Object.keys(id('ndvi').asset!.files)).toEqual(DATES); expect(id('ndvi').domain).toEqual([0, 0.9]); expect(id('ndvi').colors).toHaveLength(4);
    expect(id('ndvi_anomaly').asset).toBeTruthy(); expect(id('rusle_a').unit).toBe('t ha⁻¹ yr⁻¹');
    expect(id('burn_severity').classes).toHaveLength(5); expect(id('cumulative_deficit').unavailableReason).toContain('No definition');
    expect(a.rFactor!.byDate[DATES[0]]).toBe(5000); expect(a.rFactor!.fixed!.value).toBe(4000);
    expect(a.indices!.observations[1].a).toBeGreaterThan(0); expect(a.groups!.groupings.severity.classes).toHaveLength(5); expect(a.groups!.groupings.slope).toBeTruthy();
    expect(a.events!.events[0]).toMatchObject({ i30: 21, durationH: 6.5 }); expect(a.scenarios![0]).toMatchObject({ r: 'PRE', c: 'POST', mean: 12.3 });
  });
  it('reads the values and reproduces the delivered soil loss', async () => {
    const a = adaptWebDataset(contract(), 'private'), buf = (p: string) => { const b = files[p] as Buffer; return Promise.resolve(new Uint8Array(b).buffer as ArrayBuffer); };
    const store = new RasterStore(a.manifest, a.rFactor, buf, (p) => readValues(a.values.get(p)!, a.manifest.grid!, buf, () => Promise.resolve(null)));
    const [dem, given, calc] = await Promise.all([store.grid('dem', 'static'), store.grid('rusle_a', DATES[1]), store.soilLoss(5000, DATES[1])]);
    const i = 25 * W + 30;
    expect(dem[i]).toBe(340); expect(dem[0]).toBeNaN(); expect(given[0]).toBeNaN(); expect(Math.abs(calc[i] / given[i] - 1)).toBeLessThan(1e-5);
  });
  it('does not show a rejected layer', () => {
    const c = contract(); (c['manifest/layers.json'] as { layers: ContractLayer[] }).layers[0].quality_status = 'FAILED';
    const a = adaptWebDataset(c, 'private');
    expect(a.manifest.layers.find((l) => l.id === 'dem')!.asset).toBeUndefined(); expect(a.issues[0]).toContain('quality_status');
  });
  it('places a cropped grid by whole cells and refuses a shifted one', async () => {
    const l = { id: 'x', values_url: 'x.bin', dtype: 'int16', scale: 0.1, nodata: -1, transform: [20, 0, T[2] + 20, 0, -20, T[5] - 20], width: 2, height: 1 } as unknown as ContractLayer;
    const to = { transform: T as never, width: 3, height: 2 }, load = () => Promise.resolve(Int16Array.from([15, -1]).buffer), none = () => Promise.resolve(null);
    const g = [...await readValues(l, to, load, none)];
    expect(g[4]).toBeCloseTo(1.5); expect(g.filter((v) => !Number.isNaN(v))).toHaveLength(1);
    await expect(readValues({ ...l, transform: [20, 0, T[2] + 7, 0, -20, T[5]] }, to, load, none)).rejects.toThrow('reference grid');
  });
  it('ignores source and window suffixes of column names', () => {
    expect(numOf({ R_120_observed: 7 }, 'r')).toBe(7); expect(numOf({ EI30_observed: 8 }, 'ei30')).toBe(8); expect(layerIdFor('TPI_50m', '')).toBe('tpi');
  });
  it('accepts common spellings', () => {
    expect([layerIdFor('Delta NDVI', ''), layerIdFor('K', ''), layerIdFor('A', 'A_fixed_R_2025')]).toEqual(['ndvi_anomaly', 'k_factor', 'rusle_a_fixed']);
    expect([percent(0.98), percent(98)]).toEqual([98, 98]); expect(rowsOf({ date: ['a', 'b'], v: [1, 2] })).toEqual([{ date: 'a', v: 1 }, { date: 'b', v: 2 }]);
    expect(toAffine([526000, 20, 0, 4040560, 0, -20])).toEqual([20, 0, 526000, 0, -20, 4040560]); expect(toAffine([20, 0, 526000, 0, -20, 4040560])).toEqual([20, 0, 526000, 0, -20, 4040560]);
    expect(['t/ha/yr', 't ha-1 yr-1', 'Mg ha^-1 yr^-1', 'MJ mm ha-1 h-1 yr-1', 'degree', '1'].map(unitText)).toEqual(['t ha⁻¹ yr⁻¹', 't ha⁻¹ yr⁻¹', 't ha⁻¹ yr⁻¹', 'MJ mm ha⁻¹ h⁻¹ yr⁻¹', '°', '–']);
    expect(readLegend({ breaks: [0, 5, 10, 25], colors: ['#ffffff', '#ff0000', '#000000'] }).breaks).toEqual([0, 5, 10]);
    const head = "{'descr': '<f4', 'fortran_order': False, 'shape': (1, 2), }", pad = head.padEnd(118 - 1) + '\n', b = new Uint8Array(128 + 8);
    b.set([0x93, ...Buffer.from('NUMPY'), 1, 0, 118, 0]); b.set(Buffer.from(pad), 10); b.set(new Uint8Array(Float32Array.from([1, 2]).buffer), 128);
    expect([...Array.from(readNpy(b.buffer).data)]).toEqual([1, 2]); expect(H).toBe(50);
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
  });
  it('keeps parameters out of the public configuration', () => {
    const j = (p: string) => JSON.parse(readFileSync(p, 'utf8'));
    expect(j('config/methods.json').c_factor.parameters).toBeNull(); expect(j('config/methods.json').r_factor.parameters).toBeNull(); expect(j('config/qaqc.json').dnbr.offset).toBeNull(); expect(j('config/fixed_r.json').value).toBeNull();
    expect(j('config/demo/study.json').synthetic).toBe(true);
  });
  it('detects a private file in a build output', () => {
    const dist = path.join(dir, 'dist'), no = { productionApproved: false, publishVariables: [], numericValues: false }, yes = { productionApproved: true, publishVariables: ['ndvi'], numericValues: false };
    mkdirSync(path.join(dist, 'assets'), { recursive: true }); writeFileSync(path.join(dist, 'assets/a.js'), 'const a = "nothing private here at all, really";');
    expect(findPrivateFiles(dist, [home], no)).toEqual([]);
    cpSync(path.join(home, 'web_dataset/manifest/layers.json'), path.join(dist, 'assets/renamed.txt'));
    expect(findPrivateFiles(dist, [home], no)[0]).toContain('copy of'); rmSync(path.join(dist, 'assets/renamed.txt'));
    cpSync(path.join(home, 'web_dataset'), path.join(dist, 'data/production/web_dataset'), { recursive: true });
    expect(findPrivateFiles(dist, [home], no).length).toBeGreaterThan(10);
    const left = findPrivateFiles(dist, [home], yes);
    expect(left.some((m) => m.includes('ndvi_2025-03-14.png'))).toBe(false); expect(left.some((m) => m.includes('ndvi_2025-03-14.bin'))).toBe(true); expect(left.some((m) => m.includes('rusle_a'))).toBe(true);
  });
  it('ignores the private folders in git', () => {
    for (const p of ['data_private/web_dataset/manifest/layers.json', 'data_private/contract/a.json', 'work/x']) expect(execFileSync('git', ['check-ignore', p], { encoding: 'utf8' }).trim()).toBe(p);
    expect(execFileSync('git', ['ls-files', 'data_private', 'work'], { encoding: 'utf8' })).toBe(''); expect(readFileSync('.gitignore', 'utf8')).toContain('data_private/');
  });
});
