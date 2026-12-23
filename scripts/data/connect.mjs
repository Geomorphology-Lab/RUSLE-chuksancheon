/**
 * npm run data:connect -- <folder>
 *
 * Imports a whole delivery from one folder: contract, web dataset, pipeline and, when it is there, the
 * private configuration. An installed study.json or audit.json is never overwritten; expected.json only
 * gains the versions it lacks. If one package fails, those imported before it are exchanged back.
 */
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { byVersion, expectedByVersion, privateDir, readJson, restore, ROOT, sha256 } from './lib.mjs';

const folder = process.argv[2] && path.resolve(process.env.INIT_CWD ?? process.cwd(), process.argv[2]);
if (!folder || !existsSync(folder)) { console.error('Usage: npm run data:connect -- <folder with the delivered files>'); process.exit(1); }
const names = readdirSync(folder), archive = (re) => names.filter((n) => re.test(n) && /\.(tar\.gz|tgz|tar|zip)$/i.test(n)).sort(byVersion).at(-1);
const found = [archive(/contract/i), archive(/web_dataset/i), archive(/pipeline/i)];
if (!found[1]) { console.error(`No *web_dataset* archive in ${folder}`); process.exit(1); }
for (const [name, to] of [['study.json', 'config/study.json'], ['audit.json', 'config/audit.json'], ['expected.json', 'config/expected.json']]) {
  const target = path.join(privateDir(), to);
  if (!names.includes(name)) continue;
  const from = path.join(folder, name);
  if (existsSync(target)) {
    if (sha256(from) === sha256(target)) continue;
    if (name !== 'expected.json') { console.log(`Kept the installed ${name}. The one in the folder is different and was not used`); continue; }
    const old = expectedByVersion(readJson(target)), both = { ...expectedByVersion(readJson(from)), ...old };
    if (Object.keys(both).length > Object.keys(old).length) { copyFileSync(target, `${target}.previous`); writeFileSync(target, `${JSON.stringify(both, null, 2)}\n`); console.log(`expected.json now covers ${Object.keys(both).join(', ')}`); }
    continue;
  }
  mkdirSync(path.dirname(target), { recursive: true });
  copyFileSync(from, target);
  console.log(`Installed ${path.relative(ROOT, target)}`);
}
if (!existsSync(path.join(privateDir(), 'config/study.json'))) console.warn('  warning  data_private/config/study.json is missing, so method versions cannot be named');
const script = fileURLToPath(new URL('./import.mjs', import.meta.url));
const done = [];
for (const [i, name] of found.entries()) {
  if (!name) continue;
  const kind = ['contract', 'web_dataset', 'pipeline'][i];
  try { execFileSync(process.execPath, [script, path.join(folder, name)], { stdio: 'inherit' }); done.push(kind); } catch {
    for (const [k] of restore(done)) console.error(`${k}: returned to the package that was installed before`);
    process.exit(1);
  }
}
