/**
 * npm run data:connect -- <folder>
 *
 * Imports a whole delivery from one folder: contract, web dataset, pipeline and, when it is there, the
 * private configuration (study.json, audit.json, expected.json). Installed ones are never overwritten.
 */
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { privateDir, ROOT } from './lib.mjs';

const folder = process.argv[2] && path.resolve(process.env.INIT_CWD ?? process.cwd(), process.argv[2]);
if (!folder || !existsSync(folder)) { console.error('Usage: npm run data:connect -- <folder with the delivered files>'); process.exit(1); }
const names = readdirSync(folder), archive = (re) => names.filter((n) => re.test(n) && /\.(tar\.gz|tgz|tar|zip)$/i.test(n)).sort().at(-1);
const found = [archive(/contract/i), archive(/web_dataset/i), archive(/pipeline/i)];
if (!found[1]) { console.error(`No *web_dataset* archive in ${folder}`); process.exit(1); }
for (const [name, to] of [['study.json', 'config/study.json'], ['audit.json', 'config/audit.json'], ['expected.json', 'config/expected.json']]) {
  const target = path.join(privateDir(), to);
  if (!names.includes(name) || existsSync(target)) continue;
  mkdirSync(path.dirname(target), { recursive: true });
  copyFileSync(path.join(folder, name), target);
  console.log(`Installed ${path.relative(ROOT, target)}`);
}
if (!existsSync(path.join(privateDir(), 'config/study.json'))) console.warn('  warning  data_private/config/study.json is missing, so method versions cannot be named');
const script = fileURLToPath(new URL('./import.mjs', import.meta.url));
for (const name of found.filter(Boolean)) {
  try { execFileSync(process.execPath, [script, path.join(folder, name)], { stdio: 'inherit' }); } catch { process.exit(1); }
}
