/** npm run data:validate [-- <web_dataset folder>] */
import { existsSync, statSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import Ajv from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';
import { datasetDir, FILES, isInside, listOf, privateDir, readJson, REQUIRED, ROOT, sensitive, walk } from './lib.mjs';

/** The delivered contract wins over the provisional schemas in contract/schemas. */
export function schemaSource() {
  const delivered = path.join(privateDir(), 'contract');
  const files = walk(delivered).filter((f) => f.endsWith('.json'));
  return files.length ? { kind: 'delivered', files } : { kind: 'provisional', files: walk(path.join(ROOT, 'contract/schemas')) };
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

const BYTES = { uint8: 1, int8: 1, uint16: 2, int16: 2, uint32: 4, int32: 4, float32: 4, float64: 8 };

export function validateDataset(root) {
  const errors = [], warnings = [], json = {};
  if (!existsSync(root)) return { errors: [`${root} does not exist. Run: npm run data:import -- <archive>`], warnings, summary: null };
  const schemas = compileSchemas();
  warnings.push(...schemas.problems);
  if (schemas.kind === 'provisional') warnings.push('data_contract_v1 has not been imported, so the provisional schemas in contract/schemas were used');

  for (const [rel, name] of Object.entries(FILES)) {
    const file = path.join(root, rel);
    if (!existsSync(file)) { (REQUIRED.includes(rel) ? errors : warnings).push(`${rel} is missing`); continue; }
    try { json[rel] = readJson(file); } catch (e) { errors.push(`${rel} is not valid JSON: ${e.message}`); continue; }
    const base = path.basename(rel).replace(/\.(geo)?json$/, '');
    const check = schemas.byName.get(base) ?? schemas.byName.get(name);
    if (!check) warnings.push(`${rel}: the contract has no schema for this file`);
    else if (!check(json[rel])) errors.push(...check.errors.slice(0, 8).map((e) => `${rel}${e.instancePath} ${e.message}`));
  }

  const layers = listOf(json['manifest/layers.json'], 'layers', 'items', 'data');
  if (json['manifest/layers.json'] && !layers) errors.push('manifest/layers.json: no layer list found');
  const ids = new Set(), grids = new Map(), legends = new Map();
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
      else if (k === 'values_url' && /\.(bin|raw)$/i.test(f) && l.width && l.height) {
        const side = existsSync(`${f}.json`) ? readJson(`${f}.json`) : {}, size = BYTES[String(l.dtype ?? side.dtype ?? 'float32').toLowerCase()];
        if (!l.dtype && !side.dtype) warnings.push(`${at}: dtype is not declared, float32 is assumed`);
        if (!size) bad(`unknown dtype ${l.dtype ?? side.dtype}`);
        else if (statSync(f).size !== size * l.width * l.height) bad(`${l[k]} has ${statSync(f).size} bytes, expected ${size * l.width * l.height}`);
      }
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
    if (typeof l.valid_fraction === 'number' && l.valid_fraction < 0.7 && l.date) warnings.push(`${at}: valid fraction ${(l.valid_fraction * 100).toFixed(0)}% is below 70%`);
    if (l.legend && l.date) {
      const seen = legends.get(l.variable), now = JSON.stringify(l.legend);
      if (seen && seen !== now) warnings.push(`${at}: legend differs between dates of ${l.variable}; the first one is used for every date`);
      else legends.set(l.variable, now);
    }
  }
  if (grids.size > 1) warnings.push(`values use ${grids.size} different grids; only grids on the same 20 m lattice can be combined`);
  const secret = Object.entries(json).flatMap(([rel, d]) => sensitive(d).map((m) => `${rel} ${m}`));
  if (secret.length) warnings.push(`${secret.length} sensitive value(s), kept private and refused by data:publish. First: ${secret[0]}`);
  return { errors: [...new Set(errors)], warnings: [...new Set(warnings)], summary: { layers: layers?.length ?? 0, contract: schemas.kind, files: walk(root).length, sensitive: secret } };
}

export function report({ errors, warnings, summary }) {
  for (const w of warnings.slice(0, 40)) console.log(`  warning  ${w}`);
  if (warnings.length > 40) console.log(`  … ${warnings.length - 40} more warnings`);
  for (const e of errors.slice(0, 60)) console.error(`  ERROR    ${e}`);
  if (summary) console.log(`${summary.layers} layers, ${summary.files} files, ${summary.contract} contract: ${errors.length ? `${errors.length} error(s)` : 'valid'}`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const root = process.argv[2] ? path.resolve(process.argv[2]) : datasetDir();
  const r = validateDataset(root);
  console.log(`Validating ${path.relative(ROOT, root) || root}`);
  report(r);
  process.exitCode = r.errors.length ? 1 : 0;
}
