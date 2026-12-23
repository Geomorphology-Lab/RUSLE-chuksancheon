/**
 * npm run data:import -- <archive_path>
 *
 * Accepts the web dataset, the data contract or the pipeline package (.tar.gz, .tgz, .tar, .zip) and
 * stores it under data_private/. A dataset replaces the previous one only after it passes validation.
 * Nothing from an archive is ever executed.
 */
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { unzipSync } from 'fflate';
import * as tar from 'tar';
import { isInside, privateDir, readSums, ROOT, sha256, sumFiles, walk } from './lib.mjs';
import { report, validateDataset } from './validate.mjs';

const fail = (m) => { console.error(m); process.exit(1); };
const archive = process.argv[2] && path.resolve(process.env.INIT_CWD ?? process.cwd(), process.argv[2]);
if (!archive) fail('Usage: npm run data:import -- <archive_path>');
if (!existsSync(archive)) fail(`Not found: ${archive}`);
const home = privateDir();
if (isInside(path.join(ROOT, 'public'), home) || isInside(path.join(ROOT, 'dist'), home)) fail('PRIVATE_DATA_DIR must not be inside public/ or dist/');

mkdirSync(home, { recursive: true });
// The list next to the archive comes with the delivery. The one in data_private/ is kept from an earlier import.
const digest = sha256(archive), list = [...sumFiles(path.dirname(archive)), ...sumFiles(home)].find((f) => readSums(f).has(path.basename(archive)));
if (list) {
  if (readSums(list).get(path.basename(archive)) !== digest) fail(`Refused: the SHA-256 of ${path.basename(archive)} differs from ${path.basename(list)}. Nothing was imported.`);
  console.log(`SHA-256 of ${path.basename(archive)} matches ${path.basename(list)}`);
  const kept = path.join(home, path.basename(list));
  if (path.resolve(list) !== kept) { rmSync(kept, { force: true }); copyFileSync(list, kept); }
} else console.warn(`  warning  no SHA256SUMS entry for ${path.basename(archive)}, so the archive itself was not verified`);
const tmp = mkdtempSync(path.join(home, '.import-'));
process.on('exit', () => rmSync(tmp, { recursive: true, force: true }));

if (/\.zip$/i.test(archive)) {
  for (const [name, bytes] of Object.entries(unzipSync(readFileSync(archive)))) {
    const to = path.resolve(tmp, name);
    if (name.endsWith('/')) continue;
    if (!isInside(tmp, to)) fail(`Refused: ${name} would be written outside the import folder`);
    mkdirSync(path.dirname(to), { recursive: true });
    writeFileSync(to, bytes);
  }
} else if (/\.(tar\.gz|tgz|tar)$/i.test(archive)) {
  await tar.x({
    file: archive, cwd: tmp, strict: false, preservePaths: false,
    filter: (p, e) => { if (p.split(/[\\/]/).includes('..') || path.isAbsolute(p)) fail(`Refused: ${p} would be written outside the import folder`); return e.type !== 'SymbolicLink' && e.type !== 'Link'; },
  });
} else fail('Unsupported archive. Use .tar.gz, .tgz, .tar or .zip');

const files = walk(tmp).filter((f) => !/(^|[\\/])(__MACOSX|\._)/.test(path.relative(tmp, f)));
const manifest = files.filter((f) => /[\\/]manifest[\\/]dataset\.json$/.test(f)).sort((a, b) => a.length - b.length)[0];

function swap(from, name) {
  const to = path.join(home, name), old = `${to}.previous`;
  rmSync(old, { recursive: true, force: true });
  rmSync(`${old}.import.json`, { force: true });
  if (existsSync(to)) renameSync(to, old);
  if (existsSync(`${to}.import.json`)) renameSync(`${to}.import.json`, `${old}.import.json`);
  renameSync(from, to);
  writeFileSync(path.join(home, `${name}.import.json`), `${JSON.stringify({ archive: path.basename(archive), sha256: digest, files: walk(to).length, importedAt: new Date().toISOString() }, null, 2)}\n`);
  console.log(`Imported ${path.basename(archive)} (sha256 ${digest.slice(0, 12)}…) into ${path.relative(ROOT, to)}`);
}

if (manifest) {
  const root = path.dirname(path.dirname(manifest)), result = validateDataset(root);
  report(result);
  if (result.errors.length) fail('Import stopped. The dataset that was installed before is unchanged.');
  swap(root, 'web_dataset');
  for (const m of result.compatibility) console.log(`  ${m}`);
  console.log('To go back: npm run data:rollback. Next: npm run dev (the private dataset is only served to localhost)');
} else if (/pipeline/i.test(path.basename(archive)) || files.some((f) => f.endsWith('.py'))) {
  const only = path.join(tmp, 'content');
  if (files.length) { mkdirSync(only); for (const f of files) { const to = path.join(only, path.relative(tmp, f)); mkdirSync(path.dirname(to), { recursive: true }); copyFileSync(f, to); } }
  swap(only, 'pipeline');
  console.log('The pipeline was unpacked for review. It was not run.');
} else if (files.some((f) => f.endsWith('.json'))) {
  const only = path.join(tmp, 'content');
  mkdirSync(only);
  for (const f of files) { const to = path.join(only, path.relative(tmp, f)); mkdirSync(path.dirname(to), { recursive: true }); copyFileSync(f, to); }
  swap(only, 'contract');
  console.log('Next: npm run data:validate (checks the installed dataset against this contract)');
} else fail('Not recognised: expected web_dataset/manifest/dataset.json, JSON schemas or a pipeline package');
