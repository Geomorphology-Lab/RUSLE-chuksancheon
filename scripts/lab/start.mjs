/**
 * npm run lab [-- --port 8080 --allow 203.0.113.0/24 --name lab-pc --cert cert.pem --key key.pem]
 * npm run lab:password
 *
 * Builds the internal site into work/lab (never dist) and serves it on the network of the lab.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { hostname, networkInterfaces } from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { Writable } from 'node:stream';
import { parseArgs } from 'node:util';
import { datasetDir, privateDir, readJson, ROOT } from '../data/lib.mjs';
import { hashPassword, labServer, MIN_LENGTH, networks } from './server.mjs';

const stop = (m) => { console.error(m); process.exit(1); };
let o;
try { o = parseArgs({ options: { port: { type: 'string', default: '8080' }, allow: { type: 'string', multiple: true, default: [] }, name: { type: 'string', multiple: true, default: [] }, cert: { type: 'string' }, key: { type: 'string' }, 'set-password': { type: 'boolean', default: false } } }).values; networks(o.allow); } catch (e) { stop(e.message); }
const store = path.join(privateDir(), 'config/lab.json');

async function setPassword() {
  // Typed characters are not shown.
  let quiet = false;
  const rl = createInterface({ input: process.stdin, output: new Writable({ write(c, _, done) { if (!quiet) process.stdout.write(c); done(); } }), terminal: process.stdin.isTTY }), lines = rl[Symbol.asyncIterator]();
  const ask = async (q) => { process.stdout.write(q); quiet = true; const { value } = await lines.next(); quiet = false; process.stdout.write('\n'); return value ?? ''; };
  const first = await ask(`연구실 비밀번호 (${MIN_LENGTH}자 이상): `);
  if (first.length < MIN_LENGTH) stop(`비밀번호는 ${MIN_LENGTH}자 이상이어야 합니다.`);
  if (await ask('한 번 더: ') !== first) stop('두 입력이 다릅니다.');
  rl.close(); mkdirSync(path.dirname(store), { recursive: true }); writeFileSync(store, `${JSON.stringify(await hashPassword(first))}\n`, { mode: 0o600 });
  console.log('비밀번호를 저장했습니다. 원문은 저장하지 않습니다.');
}

if (o['set-password']) { await setPassword(); console.log('실행 중인 사이트가 있으면 다시 시작하십시오.'); process.exit(0); }
if (!existsSync(path.join(datasetDir(), 'manifest/layers.json'))) stop('연구자료가 설치되지 않았습니다. 먼저 npm run data:connect -- <폴더> 를 실행하십시오.');
if (!!o.cert !== !!o.key) stop('--cert 와 --key 는 함께 지정합니다.');
if (!existsSync(store)) await setPassword();

const site = path.join(ROOT, 'work/lab'), tls = o.cert && { cert: readFileSync(o.cert), key: readFileSync(o.key) }, port = Number(o.port);
console.log('화면을 준비합니다…');
try { execFileSync(process.execPath, [path.join(ROOT, 'node_modules/vite/bin/vite.js'), 'build', '--mode', 'lab', '--outDir', site, '--emptyOutDir', '--logLevel', 'error'], { cwd: ROOT, env: { ...process.env, BASE_PATH: '/', VITE_DATA_MODE: 'auto' }, stdio: 'inherit' }); } catch { process.exit(1); }

const seen = new Set(), clock = () => new Date().toTimeString().slice(0, 8);
const refused = (address, host) => { const k = `${address}|${host}`; if (!seen.has(k) && seen.size < 200) { seen.add(k); console.log(`${clock()}  거부: ${address} → ${host}. 연구실 주소가 맞으면 --allow 또는 --name 으로 허용하십시오.`); } };
const server = labServer({ onRefuse: refused, site, auth: readJson(store), allow: o.allow, names: [hostname(), ...o.name], tls });
// One line per computer: if nothing appears here, the request was stopped by a firewall before it arrived.
server.on('connection', (c) => { const a = c.remoteAddress; if (a && !seen.has(a) && seen.size < 200) { seen.add(a); console.log(`${clock()}  첫 접속: ${a.replace('::ffff:', '')}`); } });
server.on('error', (e) => stop(e.code === 'EADDRINUSE' ? `${port}번 포트를 이미 쓰고 있습니다. --port 로 다른 번호를 지정하십시오.` : e.message));
server.listen(port, () => {
  const scheme = tls ? 'https' : 'http', own = Object.values(networkInterfaces()).flat().filter((a) => a.family === 'IPv4' && !a.internal).map((a) => a.address);
  console.log(`\n내부용 사이트가 열렸습니다. 끄려면 Ctrl+C를 누릅니다.\n  이 컴퓨터   ${scheme}://localhost:${port}/`);
  for (const a of own) console.log(`  연구실에서  ${scheme}://${a}:${port}/`);
  if (own.some((a) => !networks(o.allow)(a))) console.log('  이 컴퓨터의 주소는 사설망이 아닙니다. 연구실에서 접속하려면 --allow <연구실 주소 범위>가 필요합니다.');
  console.log('  다른 컴퓨터에서 열었는데 여기에 "첫 접속"이 나오지 않으면 방화벽이 막고 있는 것입니다. README의 "접속이 안 될 때"를 보십시오.');
  console.log('  다른 컴퓨터에서 느리면 그 컴퓨터에서 로그인한 뒤 주소 끝에 /check 를 붙여 여십시오.');
  if (!tls) console.log('  HTTP로 전송하므로 믿을 수 있는 연구실 망에서만 쓰십시오. 공유기에서 이 포트를 외부로 열지 마십시오.');
});
