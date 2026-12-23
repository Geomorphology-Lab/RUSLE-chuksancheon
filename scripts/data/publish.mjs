/**
 * npm run data:publish -- [--dry-run]
 *
 * Copies only what config/publication.json approves from the private dataset to public/data/production.
 * Default is deny: productionApproved must be true and every layer variable must be listed.
 */
import { copyFileSync, existsSync, mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { datasetDir, FILES, listOf, readJson, REQUIRED, ROOT, sensitive, studyParameters } from './lib.mjs';
import { validateDataset } from './validate.mjs';

const pub = readJson(path.join(ROOT, 'config/publication.json')), dry = process.argv.includes('--dry-run'), src = datasetDir();
const fail = (m) => { console.error(m); process.exit(1); };
if (!pub.productionApproved) fail('Refused: productionApproved is false in config/publication.json. Nothing was copied.');
const check = validateDataset(src);
if (check.errors.length) fail(`Refused: the private dataset has ${check.errors.length} error(s). Run npm run data:validate.`);

/** Names a method version and its role, but not its coefficients or the remarks that may contain them. */
const HIDDEN = ['quality_notes', 'provenance_id', 'alpha', 'beta', 'c_floor', 'c_max', 'method_parameters', 'method', 'method_version'];
const withoutMethods = (l) => ({ ...Object.fromEntries(Object.entries(l).filter(([k]) => !HIDDEN.includes(k) && !/^R_\d+_/.test(k))), provenance_id: 'not public',
  ...(l.method || l.method_version ? { method_version: `version_${l.method?.model_role ?? l.model_role}`, model_role: l.method?.model_role ?? l.model_role } : {}) });
const DATASET = ['id', 'version', 'title_ko', 'title_en', 'study_area', 'watershed_area_km2', 'basin_cells_20m', 'grid', 'display', 'reference_dates', 'fire_reach_date', 'temporal_coverage', 'generated_at'];
const files = new Set([...REQUIRED, ...pub.publishFiles]);
for (const f of files) if (!(f in FILES)) fail(`publishFiles lists an unknown file: ${f}`);
if (!pub.methodParameters && files.has('metadata/methods.json')) fail('Refused: metadata/methods.json describes the study methods, but methodParameters is false.');
const raw = readJson(path.join(src, 'manifest/layers.json')), allowed = new Set(pub.publishVariables.map((v) => v.toLowerCase()));
const layers = listOf(raw, 'layers').filter((l) => allowed.has(String(l.variable).toLowerCase()))
  .map((l) => ({ ...(pub.methodParameters ? l : withoutMethods(l)), ...(pub.numericValues ? {} : { values_url: null }) }));
const out = new Map([...files].filter((f) => existsSync(path.join(src, f))).map((f) => [f, readJson(path.join(src, f))]));
out.set('manifest/layers.json', { meta: {}, layers });
const whole = out.get('manifest/dataset.json');
out.set('manifest/dataset.json', { ...Object.fromEntries(DATASET.filter((k) => k in whole).map((k) => [k, whole[k]])), files: {} });
const leaks = [...out].flatMap(([f, d]) => [...sensitive(d), ...studyParameters(d, pub)].map((m) => `${f} ${m}`));
if (leaks.length) fail(`Refused: sensitive values found.\n  ${leaks.slice(0, 20).join('\n  ')}`);

const assets = [...new Set(layers.flatMap((l) => [l.image_url, l.values_url]).filter(Boolean))].filter((a) => existsSync(path.join(src, a)));
console.log(`${layers.length} layers, ${out.size} JSON files, ${assets.length} raster files are approved`);
if (!dry) {
  const target = path.join(ROOT, 'public/data/production'), next = `${target}.incoming`;
  rmSync(next, { recursive: true, force: true });
  const put = (rel) => { const to = path.join(next, 'web_dataset', rel); mkdirSync(path.dirname(to), { recursive: true }); return to; };
  for (const [f, d] of out) writeFileSync(put(f), JSON.stringify(d));
  for (const a of assets) copyFileSync(path.join(src, a), put(a));
  writeFileSync(path.join(next, 'manifest.json'), `${JSON.stringify({ schemaVersion: 1, mode: 'production', status: 'contract', path: 'web_dataset/' })}\n`);
  rmSync(target, { recursive: true, force: true });
  renameSync(next, target);
  console.log('Written to public/data/production. Review the files before you commit them.');
}
