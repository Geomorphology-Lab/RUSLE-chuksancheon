/** npm run data:validate [-- <web_dataset folder>] */
import { existsSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import Ajv from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';
import { datasetDir, expectedByVersion, FILES, isInside, listOf, OPTIONAL, privateDir, readJson, readSums, REQUIRED, ROLLING, ROOT, sensitive, sha256, studyConfig, walk } from './lib.mjs';

/** The delivered contract wins over the copy in contract/schemas. */
export function schemaSource() {
  const delivered = path.join(privateDir(), 'contract');
  const files = walk(delivered).filter((f) => f.endsWith('.schema.json'));
  return files.length ? { kind: 'delivered', files } : { kind: 'repository', files: walk(path.join(ROOT, 'contract/schemas')) };
}

function compileSchemas() {
  const src = schemaSource(), ajv = new Ajv({ allErrors: true, strict: false, allowUnionTypes: true });
  addFormats(ajv);
  const byName = new Map(), problems = [];
  const parsed = src.files.flatMap((f) => { try { return [[f, readJson(f)]]; } catch { problems.push(`contract file ${path.basename(f)} is not valid JSON`); return []; } })
    .filter(([, s]) => s && typeof s === 'object' && ('$schema' in s || 'properties' in s || '$defs' in s || 'type' in s));
  for (const [f, s] of parsed) { try { ajv.addSchema({ ...s, $schema: undefined }, s.$id ?? path.basename(f)); } catch (e) { problems.push(`${path.basename(f)}: ${e.message}`); } }
  for (const [f, s] of parsed) {
    try { byName.set(path.basename(f).replace(/(\.schema)?\.json$/, '').toLowerCase(), ajv.getSchema(s.$id ?? path.basename(f))); } catch (e) { problems.push(`${path.basename(f)}: ${e.message}`); }
  }
  return { ...src, byName, problems };
}

const ROLES = ['primary', 'legacy', 'sensitivity', 'unresolved'];

export function validateDataset(root) {
  const errors = [], warnings = [], json = {};
  if (!existsSync(root)) return { errors: [`${root} does not exist. Run: npm run data:import -- <archive>`], warnings, summary: null };
  const schemas = compileSchemas();
  warnings.push(...schemas.problems);
  if (schemas.kind === 'repository') warnings.push('No delivered contract has been imported, so the schemas in contract/schemas were used');

  const present = walk(root).map((f) => path.relative(root, f).split(path.sep).join('/')), rolling = present.find((f) => ROLLING.test(f));
  if (!rolling) warnings.push('meteorology/rolling_r_<window>.json is missing');
  for (const [rel, name] of [...Object.entries(FILES), ...Object.entries(OPTIONAL).filter(([f]) => present.includes(f)), ...(rolling ? [[rolling, 'meteorology_rolling_r']] : [])]) {
    const file = path.join(root, rel);
    if (!existsSync(file)) { (REQUIRED.includes(rel) ? errors : warnings).push(`${rel} is missing`); continue; }
    try { json[rel] = readJson(file); } catch (e) { errors.push(`${rel} is not valid JSON: ${e.message}`); continue; }
    const check = name && schemas.byName.get(name);
    if (check && !check(json[rel])) errors.push(...check.errors.slice(0, 8).map((e) => `${rel}${e.instancePath} ${e.message}`));
  }

  // The package lists the digest of each of its files.
  const list = path.join(root, 'SHA256SUMS');
  let verified = 0;
  if (existsSync(list)) {
    const sums = readSums(list);
    for (const [rel, digest] of sums) {
      const f = path.resolve(root, rel);
      if (!isInside(root, f) || !existsSync(f)) errors.push(`SHA256SUMS lists ${rel}, which is not in the package`);
      else if (sha256(f) !== digest) errors.push(`${rel}: SHA-256 differs from SHA256SUMS`);
      else verified++;
    }
    for (const f of present) if (f !== 'SHA256SUMS' && !sums.has(f)) warnings.push(`${f} is not listed in SHA256SUMS`);
  } else warnings.push('The package has no SHA256SUMS, so its files were not verified');

  const layers = listOf(json['manifest/layers.json'], 'layers');
  if (json['manifest/layers.json'] && !layers) errors.push('manifest/layers.json: no layer list found');
  const ids = new Set(), grids = new Map(), perSeries = new Map();
  let unnamed = 0;
  for (const l of layers ?? []) {
    const at = `layer ${l.id}`, bad = (m) => errors.push(`${at}: ${m}`);
    if (ids.has(l.id)) bad('duplicated id');
    ids.add(l.id);
    for (const k of ['image_url', 'values_url']) {
      if (!l[k]) continue;
      if (/^[a-z]+:|^\/\//i.test(l[k])) { bad(`${k} must be a path inside the package`); continue; }
      const f = path.resolve(root, l[k]);
      if (!isInside(root, f)) bad(`${k} leaves the package folder`);
      else if (!existsSync(f)) bad(`${k} not found: ${l[k]}`);
      else if (k === 'values_url' && !/\.tiff?$/i.test(f)) bad(`${k} is not a GeoTIFF: ${l[k]}`);
    }
    if (!l.image_url && !l.values_url) warnings.push(`${at}: neither image_url nor values_url, so it will be listed as unavailable`);
    if (l.image_url && !l.corners) bad('image_url needs WGS84 corners');
    if (l.corners && JSON.stringify(l.corners).match(/-?\d+(\.\d+)?/g).some((v) => Math.abs(+v) > 180)) bad('corners are not WGS84 degrees');
    if (l.values_url) {
      const crs = l.original_crs ?? l.crs;
      if (!/(^|:)32652$/.test(String(crs))) bad(`values must be in EPSG:32652, found ${crs}`);
      if (!l.transform || !l.width || !l.height) bad('values_url needs transform, width and height');
      else {
        const key = [...l.transform.slice(0, 6), l.width, l.height].join();
        grids.set(key, [...(grids.get(key) ?? []), l.id]);
      }
      if (l.nodata === undefined) warnings.push(`${at}: nodata is not declared`);
      if (l.nodata === 0 && !/class|severity|mask|type|cover/i.test(l.variable ?? '')) bad('nodata = 0 cannot be told apart from a measured zero');
    }
    if (/^k(_factor)?$/i.test(l.variable ?? '') && /cover(age)?/i.test(`${l.id} ${l.values_url}`)) bad('looks like K coverage, not the K factor');
    const version = l.method?.method_version ?? l.method_version, role = l.method?.model_role ?? l.model_role;
    if (role != null && !ROLES.includes(role)) bad(`unknown model_role ${role}`);
    if (l.series_id && version) perSeries.set(l.series_id, (perSeries.get(l.series_id) ?? new Set()).add(`${version} (${role})`));
    if (/^(C|A|A_fixed|A_dynamic\w*|A_event|A_ratio|delta_A|persistence_type)$/.test(l.variable) && !(version && role)) unnamed++;
  }
  if (unnamed) warnings.push(`${unnamed} result(s) that depend on the C factor do not state method_version and model_role. They follow method_versions in the private study.json, or are shown as unresolved`);
  for (const [id, set] of perSeries) if (set.size > 1) errors.push(`series ${id} mixes method versions: ${[...set].join(', ')}`);
  const observations = listOf(json['manifest/observations.json'], 'observations') ?? [], counts = json['manifest/dataset.json']?.counts ?? {}, s2 = counts.sentinel2 ?? {}, ofSeries = (id) => observations.filter((o) => o.series_id === id).length;
  for (const [what, said, found] of [
    ['layers', counts.layers, ids.size], ['scene records', s2.n_scene_records, observations.length], ['monthly scenes', s2.n_monthly, ofSeries('s2_monthly_v1')], ['early April scenes', s2.n_early_april, ofSeries('s2_early_april_v1')],
    ['rain events', json['meteorology/events.json']?.meta?.n_events, listOf(json['meteorology/events.json'], 'data')?.length],
  ]) if (said !== undefined && said !== found) errors.push(`${what}: the package declares ${said}, found ${found}`);
  for (const o of observations) for (const id of o.layers ?? []) if (!ids.has(id)) errors.push(`observation ${o.observation_id} refers to the unknown layer ${id}`);
  if (grids.size > 1) warnings.push(`values use ${grids.size} different grids; only grids on the same 20 m lattice can be combined`);
  const secret = Object.entries(json).flatMap(([rel, d]) => sensitive(d).map((m) => `${rel} ${m}`));
  if (secret.length) warnings.push(`${secret.length} sensitive value(s), kept private and refused by data:publish. First: ${secret[0]}`);
  const compatibility = compatible(json['manifest/dataset.json'], layers ?? [], json, warnings);
  return { compatibility, errors: [...new Set(errors)], warnings: [...new Set(warnings)], summary: { layers: layers?.length ?? 0, contract: schemas.kind, files: present.length, values: (layers ?? []).filter((l) => l.values_url).length, observations: observations.length, verified, sensitive: secret } };
}

/** Compares the private configuration with the package. The package always wins, so differences are remarks, not errors. */
function compatible(dataset, layers, json, warnings) {
  const out = [], version = String(dataset?.version ?? 'v1'), study = existsSync(studyConfig()) ? readJson(studyConfig()) : null, wants = path.join(privateDir(), 'config/expected.json');
  const named = layers.filter((l) => l.method?.method_version ?? l.method_version), hit = (id, p) => new RegExp(`^${p.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*')}$`).test(id);
  if (study?.method_versions) {
    const both = named.filter((l) => study.method_versions.some((m) => m.match?.some((p) => hit(l.id, p))));
    if (both.length) out.push(`study.json: ${both.length} layer(s) match its method_versions, but the package names their method. The package is used.`);
    else if (!named.length) out.push(`study.json: names the method of the layers, because dataset ${version} does not.`);
  }
  if (existsSync(wants)) {
    const want = expectedByVersion(readJson(wants))[version];
    if (!want) out.push(`expected.json: has no block for dataset ${version}, so test:real will not compare counts.`);
    else for (const [k, v] of [['layers', layers.length], ['values', layers.filter((l) => l.values_url).length], ['observations', listOf(json['manifest/observations.json'], 'observations')?.length], ['events', listOf(json['meteorology/events.json'], 'data')?.length]]) {
      if (want[k] !== undefined && want[k] !== v) warnings.push(`expected.json gives ${want[k]} ${k} for dataset ${version}, found ${v}`);
    }
    if (want) out.push(`expected.json: dataset ${version} was compared.`);
  }
  return out;
}

export function report({ errors, warnings, summary }) {
  for (const w of warnings.slice(0, 40)) console.log(`  warning  ${w}`);
  if (warnings.length > 40) console.log(`  … ${warnings.length - 40} more warnings`);
  for (const e of errors.slice(0, 60)) console.error(`  ERROR    ${e}`);
  if (summary) console.log(`${summary.layers} layers (${summary.values} with values), ${summary.observations} scenes, ${summary.files} files (${summary.verified} verified by SHA-256), ${summary.contract} contract: ${errors.length ? `${errors.length} error(s)` : 'valid'}`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const root = process.argv[2] ? path.resolve(process.argv[2]) : datasetDir();
  const r = validateDataset(root);
  console.log(`Validating ${path.relative(ROOT, root) || root}`);
  report(r);
  for (const m of r.compatibility ?? []) console.log(`  ${m}`);
  process.exitCode = r.errors.length ? 1 : 0;
}
