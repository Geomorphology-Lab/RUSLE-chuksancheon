import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { hashPassword, labServer, networks, ownHost } from '../../scripts/lab/server.mjs';

const dir = mkdtempSync(path.join(tmpdir(), 'lab-')), site = path.join(dir, 'site'), home = path.join(dir, 'data_private'), before = process.env.PRIVATE_DATA_DIR, PASSWORD = '연구실 synthetic 1';
let auth: { salt: string; hash: string };
type Reply = { code: number; body: string; headers: http.IncomingHttpHeaders };
const servers: http.Server[] = [];
const start = async (extra = {}) => { const s = labServer({ site, auth, ...extra }); servers.push(s); await new Promise<void>((ok) => s.listen(0, '127.0.0.1', ok)); return (s.address() as AddressInfo).port; };
const ask = (port: number, url: string, { method = 'GET', headers = {}, body = '' }: { method?: string; headers?: Record<string, string>; body?: string } = {}) => new Promise<Reply>((ok, no) => {
  const r = http.request({ port, host: '127.0.0.1', path: url, method, headers }, (res) => { let t = ''; res.on('data', (c) => { t += c; }); res.on('end', () => ok({ code: res.statusCode!, body: t, headers: res.headers })); }); r.on('error', no); r.end(body);
});
const login = (port: number, password: string) => ask(port, '/login', { method: 'POST', body: new URLSearchParams({ password }).toString() });

beforeAll(async () => {
  auth = await hashPassword(PASSWORD); process.env.PRIVATE_DATA_DIR = home;
  for (const d of [site, path.join(home, 'web_dataset/manifest'), path.join(home, 'config')]) mkdirSync(d, { recursive: true });
  writeFileSync(path.join(site, 'index.html'), 'THE APP'); writeFileSync(path.join(home, 'web_dataset/manifest/dataset.json'), '{"x":"SECRET"}'); writeFileSync(path.join(home, 'config/lab.json'), 'HASH'); writeFileSync(path.join(home, 'config/study.json'), '{"study":1}');
});
afterAll(() => { for (const s of servers) s.close(); if (before === undefined) delete process.env.PRIVATE_DATA_DIR; else process.env.PRIVATE_DATA_DIR = before; rmSync(dir, { recursive: true, force: true }); });

describe('internal lab site', () => {
  it('shows nothing but the sign-in form without a session', async () => {
    const port = await start(); expect((await ask(port, '/')).body).toContain('name="password"'); expect((await ask(port, '/')).body).not.toContain('THE APP');
    for (const u of ['/index.html', '/private-data/manifest/dataset.json', '/private-data/study-config.json', '/data/demo/manifest.json']) for (const headers of [{}, { cookie: 'lab=guess' }]) { const r = await ask(port, u, { headers: headers as Record<string, string> }); expect(r.code, u).toBe(401); expect(r.body).toBe(''); }
  });
  it('opens the app and the data after sign-in, and closes them again', async () => {
    const port = await start(), r = await login(port, PASSWORD), set = r.headers['set-cookie']![0]; expect(r.code).toBe(303); expect(set).toMatch(/HttpOnly; SameSite=Strict/);
    const headers = { cookie: set.split(';')[0] }; expect((await ask(port, '/', { headers })).body).toBe('THE APP');
    const data = await ask(port, '/private-data/manifest/dataset.json', { headers }); expect(data.body).toContain('SECRET'); expect(data.headers['cache-control']).toBe('no-store'); expect((await ask(port, '/private-data/study-config.json', { headers })).body).toContain('study');
    for (const u of ['/private-data/../config/lab.json', '/private-data/..%2fconfig%2flab.json', '/..%2fdata_private/config/lab.json', '/private-data/%00', '/%00']) { const x = await ask(port, u, { headers }); expect(x.code, u).toBeGreaterThanOrEqual(400); expect(x.body).not.toContain('HASH'); }
    await ask(port, '/logout', { headers }); expect((await ask(port, '/private-data/manifest/dataset.json', { headers })).code).toBe(401);
  });
  it('compresses the large lists and lets browsers keep only the program files', async () => {
    const big = JSON.stringify(Array(2000).fill('synthetic')); writeFileSync(path.join(home, 'web_dataset/manifest/big.json'), big); mkdirSync(path.join(site, 'assets'), { recursive: true }); writeFileSync(path.join(site, 'assets/a.js'), '1');
    const port = await start(), headers = { cookie: (await login(port, PASSWORD)).headers['set-cookie']![0].split(';')[0], 'accept-encoding': 'gzip' }, r = await ask(port, '/private-data/manifest/big.json', { headers });
    expect(r.headers['content-encoding']).toBe('gzip'); expect(Number(r.headers['content-length'])).toBeLessThan(big.length / 10); expect(r.headers['cache-control']).toBe('no-store');
    expect((await ask(port, '/private-data/manifest/big.json', { headers: { cookie: headers.cookie } })).body).toBe(big); expect((await ask(port, '/assets/a.js', { headers })).headers['cache-control']).toContain('immutable');
  });
  it('has a check page for slow connections, after sign-in only', async () => {
    const port = await start(); expect((await ask(port, '/check')).code).toBe(303); expect((await ask(port, '/check/data')).code).toBe(401);
    const headers = { cookie: (await login(port, PASSWORD)).headers['set-cookie']![0].split(';')[0] }; expect((await ask(port, '/check', { headers })).body).toContain('접속 점검'); expect((await ask(port, '/check/data', { headers })).headers['content-length']).toBe('4000000');
  });
  it('slows down guessing, also when the guesses arrive together', async () => {
    const port = await start(), codes = (await Promise.all(Array.from({ length: 12 }, (_, i) => login(port, `wrong ${i}`)))).map((r) => r.code);
    expect(codes.filter((c) => c === 401)).toHaveLength(5); expect(codes.filter((c) => c === 429)).toHaveLength(7); expect((await login(port, PASSWORD)).code).toBe(429);
  });
  it('answers only by address or own name, so tunnels and rebound names fail', async () => {
    const port = await start({ names: ['lab-pc'] });
    for (const [host, code] of [['192.168.0.5:8080', 200], ['lab-pc:8080', 200], ['lab-pc.local', 200], ['evil.example', 403], ['abc.ngrok.app', 403]] as const) expect((await ask(port, '/', { headers: { host } })).code, host).toBe(code);
    expect((await ask(port, '/login', { method: 'POST', headers: { 'sec-fetch-site': 'cross-site' }, body: 'password=x' })).code).toBe(403); expect(ownHost(undefined)).toBe(false);
  });
  it('accepts private networks, and others only when they are named', () => {
    const near = networks(), more = networks(['203.0.113.0/24']);
    for (const a of ['192.168.0.7', '10.1.2.3', '172.20.0.1', '::ffff:192.168.0.7', '127.0.0.1', '::1', 'fe80::1%eth0']) expect(near(a), a).toBe(true);
    for (const a of ['203.0.113.9', '8.8.8.8', '172.32.0.1', '2001:db8::1', '', undefined]) expect(near(a), String(a)).toBe(false);
    expect(more('203.0.113.9')).toBe(true); expect(more('203.0.114.9')).toBe(false); for (const bad of ['0.0.0.0/0', 'lab', '1.2.3.4/33']) expect(() => networks([bad]), bad).toThrow();
  });
});
