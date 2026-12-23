/** Shared by data:import, data:validate, data:publish and the Vite plugins. */
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, renameSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = fileURLToPath(new URL('../../', import.meta.url));
/** Everything private lives here. The folder is ignored by git. */
export const privateDir = () => path.resolve(ROOT, process.env.PRIVATE_DATA_DIR ?? 'data_private');
export const datasetDir = () => path.join(privateDir(), 'web_dataset');

/** Files of the contract, with the schema that checks each of them. */
export const FILES = {
  'manifest/dataset.json': 'dataset', 'manifest/layers.json': 'layers', 'manifest/observations.json': 'observations', 'manifest/availability.json': 'availability',
  'boundaries/watershed.geojson': 'boundary', 'boundaries/streams.geojson': 'boundary',
  'timeseries/watershed.json': 'timeseries', 'timeseries/severity.json': 'timeseries', 'timeseries/forest.json': 'timeseries', 'timeseries/terrain.json': 'timeseries',
  'meteorology/daily.json': 'meteorology_daily', 'meteorology/monthly.json': 'meteorology_monthly', 'meteorology/annual.json': null, 'meteorology/events.json': 'meteorology_events',
  'statistics/summary.json': 'summary', 'statistics/rusle_scenarios.json': 'rusle_scenarios',
  'metadata/methods.json': 'methods', 'metadata/quality.json': 'quality', 'metadata/version.json': 'version',
};
/** The window length of this table is a study parameter, so its name is looked up instead of written here. */
export const ROLLING = /^meteorology\/rolling_r_\w+\.json$/;
/** Added in contract v1.1. A v1 package does not have them. */
export const OPTIONAL = { 'statistics/c_factor_versions.json': 'c_factor_versions' };
/** Without these there is nothing to show. The others only switch features off. */
export const REQUIRED = ['manifest/dataset.json', 'manifest/layers.json', 'boundaries/watershed.geojson'];

export function walk(dir) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]));
}
export const sha256 = (file) => createHash('sha256').update(readFileSync(file)).digest('hex');
export const readJson = (file) => JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
export const isInside = (root, file) => { const r = path.relative(root, file); return r !== '' && !r.startsWith('..') && !path.isAbsolute(r); };
export const listOf = (data, ...keys) => (Array.isArray(data) ? data : keys.map((k) => data?.[k]).find(Array.isArray) ?? null);

export const studyConfig = () => path.resolve(ROOT, process.env.STUDY_CONFIG ?? path.join(privateDir(), 'config/study.json'));

const SITE_ID = /^WF[-_ ]?\d{1,2}$/i;
const COORD_KEY = /^(lon|lat|lng|longitude|latitude|easting|northing|x_utm|y_utm|utm_x|utm_y|coordinates?)$/i;
const MICROBE_KEY = /(microb|shannon|faith|chao1?|\basv|otu|bray_?curtis|16s|its2?_)/i;

/** Paths of values that must never be public: positions of WF sites and microbial data. */
export function sensitive(node, at = '$', site = false, out = []) {
  if (Array.isArray(node)) node.forEach((v, i) => sensitive(v, `${at}[${i}]`, site, out));
  else if (node && typeof node === 'object') {
    const here = site || Object.values(node).some((v) => typeof v === 'string' && SITE_ID.test(v))
      || Object.values(node.properties ?? {}).some((v) => typeof v === 'string' && SITE_ID.test(v));
    for (const [k, v] of Object.entries(node)) {
      const p = `${at}.${k}`;
      if (v !== null && MICROBE_KEY.test(k)) out.push(`${p}: microbial data`);
      else if (v !== null && here && COORD_KEY.test(k)) out.push(`${p}: WF site position`);
      else sensitive(v, p, here || SITE_ID.test(k), out);
    }
  }
  return out;
}

const PARAMETER_KEY = /(^(c_)?(alpha|beta)$|dnbr.*offset|offset.*dnbr|event_?gap|minimum_?(event|15)|energy_?(max|a|b)$|window_?days|^c_?(floor|max|min)$|^method(_parameters)?$|^r_value$|^R_\d+_observed$)/i;
const WINDOW_NAME = /(^|[_/])\d{2,3}d([_./]|$)|\bper \d+ ?d\b|\(\d{2,3} d\b/i;
/** Coefficients also hide in names, such as a<n>p<n> for a decimal number. */
const COEFFICIENT_NAME = /(^|[_/])a\d+(p\d+)?([_./]|$)/i;
const FIXED_R_KEY = /((^|_)r_fixed|fixed_r|(^|_)a_fixed|a_?fixed)/i;

/** Paths of study parameters in published JSON that config/publication.json does not allow. */
export function studyParameters(node, pub, at = '$', out = []) {
  if (typeof node === 'string') { if (!pub.methodParameters && WINDOW_NAME.test(node)) out.push(`${at}: name with the length of the R window`); else if (!pub.methodParameters && COEFFICIENT_NAME.test(node)) out.push(`${at}: name with a coefficient`); } else if (Array.isArray(node)) node.forEach((v, i) => studyParameters(v, pub, `${at}[${i}]`, out));
  else if (node && typeof node === 'object') for (const [k, v] of Object.entries(node)) {
    if (v !== null && !pub.methodParameters && PARAMETER_KEY.test(k)) out.push(`${at}.${k}: study parameter`);
    else if (v !== null && !pub.fixedR && FIXED_R_KEY.test(k)) out.push(`${at}.${k}: fixed R or a value derived from it`);
    else studyParameters(v, pub, `${at}.${k}`, out);
  }
  return out;
}

/** Files of an approved contract package: referenced by a layer whose variable config/publication.json lists. */
function approvedFiles(dist, pub) {
  const root = path.join(dist, 'data/production/web_dataset'), list = path.join(root, 'manifest/layers.json');
  if (!pub.productionApproved || !existsSync(list)) return new Set();
  const ok = new Set(pub.publishVariables.map((v) => v.toLowerCase()));
  const layers = (listOf(readJson(list), 'layers') ?? []).filter((l) => ok.has(String(l.variable).toLowerCase()));
  return new Set(layers.flatMap((l) => [l.image_url, ...(pub.numericValues ? [l.values_url, l.values_url && `${l.values_url}.json`] : [])]).filter(Boolean).map((f) => path.join(root, f)));
}

/**
 * Problems in a build output: copies of private files, private folders, research data without approval,
 * and site positions or microbial data outside the synthetic demo.
 */
export function findPrivateFiles(dist, dirs = [privateDir()], pub = readJson(path.join(ROOT, 'config/publication.json'))) {
  const approved = approvedFiles(dist, pub), production = path.join(dist, 'data/production');
  const known = new Map(dirs.flatMap(walk).filter((f) => statSync(f).size > 32).map((f) => [sha256(f), f]));
  return walk(dist).flatMap((f) => {
    if (approved.has(f)) return [];
    const hit = known.get(sha256(f));
    if (hit) return [`${path.relative(dist, f)} is a copy of ${path.relative(ROOT, hit)}`];
    if (/(^|[\\/])(data_private|private-data|web_dataset_private)([\\/]|$)/.test(path.relative(dist, f))) return [`${path.relative(dist, f)} is in a private folder`];
    if (isInside(production, f)) {
      if (!pub.productionApproved && path.relative(production, f) !== 'manifest.json') return [`${path.relative(dist, f)} is research data, but productionApproved is false`];
      if (isInside(path.join(production, 'web_dataset'), f) && /json$/.test(f)) return [...sensitive(readJson(f)), ...studyParameters(readJson(f), pub)].slice(0, 5).map((m) => `${path.relative(dist, f)} ${m}`);
    }
    return [];
  });
}

/** Lines of a SHA256SUMS file -> Map(relative path, digest). */
export function readSums(file) {
  return new Map(readFileSync(file, 'utf8').split('\n').flatMap((line) => { const m = /^([0-9a-f]{64})\s+\*?(?:\.\/)?(.+?)\s*$/i.exec(line); return m ? [[m[2], m[1].toLowerCase()]] : []; }));
}

/** Digest lists are named SHA256SUMS, with or without a version, for example SHA256SUMS_v1_1. */
export const sumFiles = (dir) => (existsSync(dir) ? readdirSync(dir).filter((f) => /^SHA256SUMS([._-]?v?[\w.-]*)?$/i.test(f)).sort().reverse().map((f) => path.join(dir, f)) : []);

/** 'data_contract_v1_1.zip' -> [1, 1]. Versions are compared as numbers, because v1_10 follows v1_9. */
export const versionOf = (name) => (/_v(\d+(?:[._]\d+)*)(?=\D*$|\.)/i.exec(name)?.[1] ?? '0').split(/[._]/).map(Number);
export const byVersion = (a, b) => { const x = versionOf(a), y = versionOf(b); for (let i = 0; i < Math.max(x.length, y.length); i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) - (y[i] ?? 0); return a.localeCompare(b); };

/** Exchanges the installed packages with their predecessors -> [[name, archive]]. */
export function restore(names, home = privateDir()) {
  return names.flatMap((name) => {
    const now = path.join(home, name), old = `${now}.previous`, spare = `${now}.swap`;
    if (!/^(web_dataset|contract|pipeline)$/.test(name) || !existsSync(old)) return [];
    for (const [a, b, c] of [[now, old, spare], [`${now}.import.json`, `${old}.import.json`, `${spare}.import.json`]]) {
      if (existsSync(a)) renameSync(a, c);
      if (existsSync(b)) renameSync(b, a);
      if (existsSync(c)) renameSync(c, b);
    }
    const note = `${now}.import.json`;
    return [[name, existsSync(note) ? readJson(note).archive : null]];
  });
}

/** expected.json holds one block per dataset version. The first form had a single block, for v1. */
export const expectedByVersion = (json) => (json && 'layers' in json ? { v1: json } : (json ?? {}));
