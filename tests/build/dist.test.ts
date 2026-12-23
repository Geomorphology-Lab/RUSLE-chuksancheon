/** Builds the site with a private package installed and proves that none of it reaches the output. */
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { findPrivateFiles } from '../../scripts/data/lib.mjs';
import { makePackage } from '../unit/makePackage.mjs';

const dir = mkdtempSync(path.join(tmpdir(), 'dist-')), home = path.join(dir, 'data_private'), out = path.join(dir, 'out');
const MARK = 'PRIVATE_MARKER_7f3a', env = { ...process.env, PRIVATE_DATA_DIR: home, BASE_PATH: '/RUSLE-chuksancheon/' };
const build = (to: string, more: string[] = [], mode = 'auto') => { try { execFileSync('npx', ['vite', 'build', '--outDir', to, '--emptyOutDir', ...more], { env: { ...env, VITE_DATA_MODE: mode }, encoding: 'utf8', stdio: 'pipe' }); return ''; } catch (e) { return String((e as { stderr: string }).stderr); } };
const files = (d: string): string[] => readdirSync(d, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => path.join(e.parentPath, e.name));

beforeAll(async () => {
  const pkg = path.join(dir, 'p.tar.gz');
  await makePackage(pkg, (f) => { const d = JSON.parse(String(f['manifest/dataset.json'])); d.title_en = MARK; f['manifest/dataset.json'] = JSON.stringify(d); });
  mkdirSync(path.join(home, 'config'), { recursive: true }); writeFileSync(path.join(home, 'config/study.json'), JSON.stringify({ methods: { c_factor: { verified: true, evidence: MARK, parameters: { alpha: 9.87654 } } }, fixed_r: { value: 9876.54321, source: MARK } }));
  execFileSync('node', ['scripts/data/import.mjs', pkg], { env, stdio: 'pipe' });
  expect(build(out)).toBe('');
}, 120000);
afterAll(() => rmSync(dir, { recursive: true, force: true }));

it('contains no private file and no private text', () => {
  expect(findPrivateFiles(out, [home, path.resolve('data_private')])).toEqual([]);
  for (const f of files(out)) for (const t of [MARK, '9.87654', '9876.54321']) expect(readFileSync(f).includes(t), `${f} ${t}`).toBe(false);
});
it('has no code that asks for the private data', () => {
  for (const f of files(out).filter((x) => x.endsWith('.js'))) expect(readFileSync(f, 'utf8').includes('private-data/'), f).toBe(false);
});
it('holds no research data while publication is not approved', () => expect(files(path.join(out, 'data/production')).map((f) => path.basename(f))).toEqual(['manifest.json']));
it('uses the repository sub-path and a 404 page', () => {
  const html = readFileSync(path.join(out, 'index.html'), 'utf8');
  expect(html).toContain('src="/RUSLE-chuksancheon/assets/'); expect(html).not.toContain('"/chuksancheon/'); expect(readFileSync(path.join(out, '404.html'), 'utf8')).toBe(html);
});
it('keeps the internal lab build out of the published folder', () => { expect(build(path.join(dir, 'lab'), ['--mode', 'lab'])).toContain('The lab build may only be written to work/'); expect(existsSync(path.join(dir, 'lab'))).toBe(false); });
it('fails the build when a private file is copied into public/', () => {
  const pub = path.join(dir, 'public'); // a copy of public/ with one leaked file
  cpSync('public', pub, { recursive: true }); cpSync(path.join(home, 'web_dataset/layers/static/slope.tif'), path.join(pub, 'data/extra.tif'));
  const cfg = path.resolve(`node_modules/.leak-${process.pid}.config.mjs`);
  execFileSync('node', ['-e', `require('fs').writeFileSync(${JSON.stringify(cfg)}, ${JSON.stringify(`import { noPrivateInDist } from ${JSON.stringify(path.resolve('scripts/data/vite-private.mjs'))};\nexport default { root: ${JSON.stringify(path.join(dir, 'mini'))}, publicDir: ${JSON.stringify(pub)}, plugins: [noPrivateInDist()] };`)})`]);
  execFileSync('node', ['-e', `const fs=require('fs');fs.mkdirSync(${JSON.stringify(path.join(dir, 'mini'))});fs.writeFileSync(${JSON.stringify(path.join(dir, 'mini/index.html'))},'<p>x</p>')`]);
  try { expect(build(path.join(dir, 'leak'), ['--config', cfg])).toContain('Private research data in the build output'); } finally { rmSync(cfg, { force: true }); }
});
it('drops the demo from a production build', () => { const p = path.join(dir, 'prod'); expect(build(p, [], 'production')).toBe(''); expect(existsSync(path.join(p, 'data/demo'))).toBe(false); });
