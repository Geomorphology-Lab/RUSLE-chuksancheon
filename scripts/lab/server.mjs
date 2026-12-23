/**
 * The internal site of the lab: the app and the private dataset, behind one shared password.
 * Nothing is sent before sign-in, not even the app. Only addresses of private networks may connect,
 * unless more are allowed when it is started.
 */
import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { createReadStream, existsSync, statSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import http from 'node:http';
import https from 'node:https';
import { BlockList, isIP } from 'node:net';
import { hostname } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { gzip } from 'node:zlib';
import { isInside } from '../data/lib.mjs';
import { CHECK_PAGE, SAMPLE } from './check.mjs';
import { MIME, privateFile } from '../data/vite-private.mjs';

const derive = promisify(scrypt), pack = promisify(gzip), PACKED = /\.(html|js|css|svg|json|geojson|csv)$/i, KEEP = 64e6, HOURS = 12, TRIES = 5, PAUSE = 60_000, MAX_FORM = 4096, MAX_CLIENTS = 5000;
export const MIN_LENGTH = 10;

export async function hashPassword(password) {
  const salt = randomBytes(16);
  return { salt: salt.toString('hex'), hash: (await derive(password.normalize('NFC'), salt, 32)).toString('hex') };
}
async function matches(password, { salt, hash }) { return timingSafeEqual(await derive(password.normalize('NFC'), Buffer.from(salt, 'hex'), 32), Buffer.from(hash, 'hex')); }

/** Private ranges of IPv4 and IPv6, plus the networks given as 'address/bits' or a single address. */
export function networks(extra = []) {
  const list = new BlockList();
  for (const net of ['127.0.0.0/8', '10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16', '169.254.0.0/16', '::1/128', 'fc00::/7', 'fe80::/10', ...extra]) {
    const [address, bits] = net.split('/'), kind = isIP(address), size = bits === undefined ? (kind === 6 ? 128 : 32) : Number(bits);
    if (!kind || !Number.isInteger(size) || size < 8 && extra.includes(net) || size > (kind === 6 ? 128 : 32)) throw new Error(`Not a network that can be allowed: ${net}. Example: 203.0.113.0/24`);
    list.addSubnet(address, size, kind === 6 ? 'ipv6' : 'ipv4');
  }
  return (raw) => { const a = (raw ?? '').replace(/^::ffff:(?=\d+\.)/i, '').replace(/%.*$/, ''), kind = isIP(a); return kind > 0 && list.check(a, kind === 6 ? 'ipv6' : 'ipv4'); };
}

/** An address or this computer's own name. Other names come from DNS rebinding or a public tunnel. */
export function ownHost(header, names = [hostname()]) {
  const host = (header ?? '').toLowerCase().replace(/:\d+$/, '').replace(/^\[|\]$/g, '');
  return isIP(host) > 0 || host === 'localhost' || names.some((n) => { const own = n.toLowerCase(); return host === own || host === `${own.replace(/\.local$/, '')}.local`; });
}

const page = (message = '') => `<!doctype html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>Chuksancheon Watershed Observatory</title>
<style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#e8edf0;color:#12324d;font:16px/1.5 system-ui,sans-serif}form{box-sizing:border-box;width:min(22rem,92vw);background:#fff;border:1px solid #c9d3da;padding:1.5rem}h1{font-size:1.1rem;margin:0}p{margin:.25rem 0 1rem;color:#4d5f6e;font-size:.9rem}label{display:block;font-size:.9rem;margin-bottom:.25rem}input,button{box-sizing:border-box;width:100%;font:inherit;padding:.5rem .6rem;border:1px solid #8fa1ae}button{margin-top:.75rem;background:#12324d;color:#fff;border-color:#12324d;cursor:pointer}:focus-visible{outline:2px solid #0f7b7b;outline-offset:2px}[role=alert]{color:#a3261f;margin:.75rem 0 0}</style></head>
<body><form method="post" action="/login"><h1>Chuksancheon Watershed Observatory</h1><p>연구실 내부용 · 미공개 연구자료<br>Lab only. Unpublished research data.</p><label for="p">비밀번호 / Password</label><input id="p" name="password" type="password" autocomplete="current-password" required autofocus>${message ? `<p role="alert">${message}</p>` : ''}<button>들어가기 / Sign in</button></form></body></html>`;

/** -> http(s) server. `site` is the folder of the lab build, `auth` the stored { salt, hash }. */
export function labServer({ site, auth, allow = [], names, tls, onRefuse = () => {} }) {
  const near = networks(allow), sessions = new Map(), failures = new Map(), cookie = tls ? '__Host-lab' : 'lab';
  const send = (res, code, body = '', headers = {}) => { res.writeHead(code, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', ...headers }); res.end(body); };
  // Compressed copies stay in memory, because the large lists are read on every visit.
  const packed = new Map();
  const compressed = async (name, { size, mtimeMs }) => {
    const key = `${name}|${size}|${mtimeMs}`;
    if (!packed.has(key)) {
      if (packed.size > 400) packed.clear();
      const job = readFile(name).then((b) => pack(b, { level: 6 })); packed.set(key, job); job.catch(() => packed.delete(key));
    }
    return packed.get(key);
  };
  const file = async (req, res, name, cache) => {
    const info = existsSync(name) && statSync(name);
    if (!info || !info.isFile()) return send(res, 404);
    const head = { 'Content-Type': MIME[path.extname(name).toLowerCase()] ?? 'application/octet-stream', 'Cache-Control': cache, Vary: 'Accept-Encoding' };
    if (PACKED.test(name) && info.size > 1024 && info.size < KEEP && /\bgzip\b/.test(req.headers['accept-encoding'] ?? '')) {
      const body = await compressed(name, info);
      res.writeHead(200, { ...head, 'Content-Encoding': 'gzip', 'Content-Length': body.length }); return res.end(body);
    }
    res.writeHead(200, { ...head, 'Content-Length': info.size });
    createReadStream(name).on('error', () => res.destroy()).pipe(res);
  };
  const sessionOf = (req) => {
    const id = (req.headers.cookie ?? '').split(/;\s*/).find((c) => c.startsWith(`${cookie}=`))?.slice(cookie.length + 1), end = id && sessions.get(id);
    if (end && end > Date.now()) return id;
    if (id) sessions.delete(id);
    return null;
  };
  const prune = (map, live) => { if (map.size >= MAX_CLIENTS) for (const [k, v] of map) if (!live(v)) map.delete(k); };
  async function login(req, res) {
    let form = '';
    for await (const part of req) { form += part; if (form.length > MAX_FORM) return send(res, 413, '', { Connection: 'close' }); }
    const who = req.socket.remoteAddress, now = Date.now(), past = failures.get(who);
    if (past && past.until > now) return send(res, 429, page('잠시 후 다시 시도하십시오. / Try again in a minute.'), { 'Retry-After': '60' });
    // Counted before the slow check, so that parallel guesses cannot pass the limit.
    const count = (past && past.until === 0 ? past.count : 0) + 1;
    prune(failures, (v) => v.until > now); failures.set(who, { count, until: count >= TRIES ? now + PAUSE : 0 });
    if (!await matches(new URLSearchParams(form).get('password') ?? '', auth)) return send(res, 401, page('비밀번호가 맞지 않습니다. / Wrong password.'));
    failures.delete(who);
    const id = randomBytes(32).toString('base64url'); prune(sessions, (end) => end > now); sessions.set(id, now + HOURS * 3_600_000);
    send(res, 303, '', { Location: '/', 'Set-Cookie': `${cookie}=${id}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${HOURS * 3600}${tls ? '; Secure' : ''}` });
  }
  const handle = async (req, res) => {
    for (const [k, v] of [['X-Content-Type-Options', 'nosniff'], ['X-Frame-Options', 'DENY'], ['Referrer-Policy', 'no-referrer'], ['X-Robots-Tag', 'noindex'], ['Cross-Origin-Resource-Policy', 'same-origin']]) res.setHeader(k, v);
    if (!near(req.socket.remoteAddress) || !ownHost(req.headers.host, names)) { onRefuse(req.socket.remoteAddress, req.headers.host); return send(res, 403, 'Not available from this network'); }
    const from = req.headers['sec-fetch-site'], url = (req.url ?? '/').split('?')[0];
    if (from === 'cross-site' && (req.method !== 'GET' || req.headers['sec-fetch-mode'] !== 'navigate')) return send(res, 403);
    if (url === '/login' && req.method === 'POST') return login(req, res);
    if (req.method !== 'GET') return send(res, 405);
    const id = sessionOf(req);
    if (!id) return url === '/' ? send(res, 200, page()) : send(res, ['/login', '/logout', '/check'].includes(url) ? 303 : 401, '', ['/login', '/logout', '/check'].includes(url) ? { Location: '/' } : {});
    if (url === '/logout') { sessions.delete(id); return send(res, 303, '', { Location: '/', 'Set-Cookie': `${cookie}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0${tls ? '; Secure' : ''}` }); }
    if (url === '/check') return send(res, 200, CHECK_PAGE);
    if (url === '/check/ping') return send(res, 200, 'ok');
    if (url === '/check/data') return send(res, 200, SAMPLE, { 'Content-Type': 'application/octet-stream', 'Content-Length': SAMPLE.length });
    if (url.startsWith('/private-data/')) {
      const found = privateFile(url.slice('/private-data/'.length));
      return found.file ? file(req, res, found.file, 'no-store') : send(res, found.code, found.body ?? '', { 'Content-Type': 'application/json' });
    }
    let name;
    try { name = path.resolve(site, `.${decodeURIComponent(url === '/' ? '/index.html' : url)}`); } catch { return send(res, 400); }
    return name.includes('\0') || !isInside(site, name) ? send(res, 404) : file(req, res, name, url.startsWith('/assets/') ? 'private, max-age=31536000, immutable' : 'no-store');
  };
  const safe = (req, res) => handle(req, res).catch(() => { if (res.headersSent) res.destroy(); else send(res, 500); });
  return tls ? https.createServer(tls, safe) : http.createServer(safe);
}
