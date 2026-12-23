/**
 * npm run audit:public [-- <git revision>]   (default: HEAD)
 *
 * Checks every file version and message in the whole history of a revision before it is pushed:
 * forbidden paths, copies of private files, credentials, internal paths, and values taken from
 * data_private/. The values themselves are never written in this public script: they are read from
 * the private study configuration, from data_private/config/audit.json ([{name, pattern, demo}])
 * and from the numbers of 7 or more significant digits in the private tables.
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { privateDir, readJson, ROOT, walk } from './lib.mjs';

const rev = process.argv[2] ?? 'HEAD', git = (...a) => execFileSync('git', a, { cwd: ROOT, maxBuffer: 2 ** 30 });
const digits = (n) => n.replace(/^-|\./g, '').replace(/^0+/, '').length;
// Constants such as 1.000001 say nothing about the study: at least three digits must differ from zero.
const telling = (n) => n.replace(/[-.0]/g, '').length > 2;
const numbers = (text) => (text.match(/-?\d+\.\d+/g) ?? []).filter((n) => digits(n) >= 7 && telling(n)).map((n) => n.replace('-', ''));
const TEXT = /\.(csv|json|geojson|txt|md|py)$/i;

const home = privateDir(), own = walk(home).filter((f) => statSync(f).size > 32), copies = new Set(own.map((f) => createHash('sha256').update(readFileSync(f)).digest('hex')));
const values = new Set(own.filter((f) => TEXT.test(f) && statSync(f).size < 2e7).flatMap((f) => numbers(readFileSync(f, 'utf8'))));
const list = path.join(home, 'config/audit.json'), patterns = (existsSync(list) ? readJson(list) : []).map((p) => ({ ...p, re: new RegExp(p.pattern, 'i') }));
const SECRETS = [[/-----BEGIN [A-Z ]*PRIVATE KEY-----/, 'private key'], [/\bgh[pousr]_[A-Za-z0-9]{30,}/, 'GitHub token'], [/\bAIza[0-9A-Za-z_-]{30,}/, 'Google key'], [/\bAKIA[0-9A-Z]{16}\b/, 'AWS key'],
  [/authKey=[A-Za-z0-9_-]{16,}/, 'KMA key'], [/"private_key(_id)?"\s*:\s*"[^"]{8,}/, 'service account'], [/\/(?!data\/(?:demo|production)\/)(home|scratch|data\d*|gpfs|lustre|work\d+)\/[a-z][\w.-]+\/[\w.-]+/i, 'internal path']];
const FORBIDDEN = /(^|\/)(data_private|work|dist|test-results)\/|\.(pem|key|tif|gpkg|shp)$|(^|\/)\.env$|private_v\d/i;

const found = [], blobs = new Map();
for (const line of git('rev-list', '--objects', rev).toString().split('\n')) { const i = line.indexOf(' '); if (i > 0 && line.slice(i + 1)) blobs.set(line.slice(0, i), line.slice(i + 1)); }
const scan = (name, text, demo) => {
  for (const [re, what] of SECRETS) { const m = re.exec(text); if (m) found.push(`${name}: ${what}`); }
  for (const p of name === 'package-lock.json' ? [] : patterns) if ((!demo || p.demo) && p.re.test(text)) found.push(`${name}: ${p.name}`);
  const hit = numbers(text).filter((n) => values.has(n));
  if (hit.length) found.push(`${name}: ${hit.length} number(s) that also occur in private tables`);
};
let files = 0;
for (const [id, name] of blobs) {
  if (git('cat-file', '-t', id).toString().trim() !== 'blob') continue;
  files++;
  // GeoTIFFs of the synthetic demo are the only rasters that may be public.
  const demo = name.startsWith('public/data/demo/');
  if (FORBIDDEN.test(name) && !(demo && name.endsWith('.tif'))) found.push(`${name}: forbidden path`);
  const body = git('cat-file', 'blob', id);
  if (copies.has(createHash('sha256').update(body).digest('hex'))) found.push(`${name}: copy of a private file`);
  if (!body.subarray(0, 4096).includes(0)) scan(name, body.toString('utf8'), demo);
}
const commits = git('rev-list', rev).toString().trim().split('\n');
for (const c of commits) scan(`commit ${c.slice(0, 7)}`, git('log', '-1', '--format=%an%n%ae%n%B', c).toString(), false);

console.log(`${commits.length} commit(s), ${files} file versions; compared with ${own.length} private files, ${values.size} private numbers and ${patterns.length} private patterns`);
if (!own.length) console.warn('data_private/ is empty here, so only paths and credentials were checked');
if (found.length) { console.error(`Do not push:\n  ${[...new Set(found)].join('\n  ')}`); process.exit(1); }
console.log('No private information found');
