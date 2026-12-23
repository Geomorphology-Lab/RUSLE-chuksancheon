import { createReadStream, existsSync, statSync } from 'node:fs';
import path from 'node:path';
import { datasetDir, findPrivateFiles, isInside, privateDir, studyConfig } from './lib.mjs';

export const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.woff': 'font/woff', '.csv': 'text/csv; charset=utf-8', '.json': 'application/json', '.geojson': 'application/geo+json', '.png': 'image/png', '.webp': 'image/webp', '.tif': 'image/tiff', '.tiff': 'image/tiff' };
const LOCAL_IP = /^(::1|127\.\d+\.\d+\.\d+|::ffff:127\.\d+\.\d+\.\d+)$/;
const LOCAL_HOST = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i;

/** Both checks matter: the address stops other machines, the host name stops DNS rebinding from a web page. */
export const isLocalRequest = (address, host) => LOCAL_IP.test(address ?? '') && LOCAL_HOST.test(host ?? '');

/** The file behind a path below private-data/ -> { file } or { code, body }. */
export function privateFile(rel) {
  // The study parameters are kept outside the dataset. The page may read this one file.
  if (rel === 'study-config.json') return existsSync(studyConfig()) ? { file: studyConfig() } : { code: 200, body: 'null' };
  let file;
  try { file = path.resolve(datasetDir(), decodeURIComponent(rel)); } catch { return { code: 400 }; }
  if (file.includes('\0') || !isInside(datasetDir(), file) || !existsSync(file) || !statSync(file).isFile()) return { code: 404 };
  return { file };
}

/** Dev server only: serves data_private/web_dataset under <base>private-data/ to this computer. */
export function privateData() {
  let base = '/';
  return {
    name: 'private-data', apply: 'serve',
    configResolved(c) { base = c.base; },
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const url = (req.url ?? '').split('?')[0], prefix = [`${base}private-data/`, '/private-data/'].find((p) => url.startsWith(p));
        if (!prefix) return next();
        const end = (code) => { res.statusCode = code; res.setHeader('Cache-Control', 'no-store'); res.end(); };
        if (!isLocalRequest(req.socket.remoteAddress, req.headers.host)) return end(403);
        const site = req.headers['sec-fetch-site'];
        if (site && site !== 'same-origin' && site !== 'none') return end(403);
        const { file, code, body } = privateFile(url.slice(prefix.length));
        if (!file && body === undefined) return end(code);
        res.setHeader('Content-Type', MIME[path.extname(file ?? 'x.json').toLowerCase()] ?? 'application/octet-stream');
        res.setHeader('Cache-Control', 'no-store');
        if (!file) return res.end(body);
        createReadStream(file).pipe(res);
      });
    },
  };
}

/** Production build only: fails when any private file reached the output folder. */
export function noPrivateInDist() {
  let out = 'dist';
  return {
    name: 'no-private-in-dist', apply: 'build', enforce: 'post',
    configResolved(c) { out = path.resolve(c.root, c.build.outDir); },
    generateBundle() {
      // Data imported by source code would be inside a script, where a file comparison cannot see it.
      const found = [...this.getModuleIds()].filter((id) => isInside(privateDir(), id.split('?')[0]));
      if (found.length) throw new Error(`Source code imports private data: ${found.join(', ')}`);
    },
    closeBundle: { order: 'post', sequential: true, handler() {
      const found = findPrivateFiles(out);
      if (found.length) throw new Error(`Private research data in the build output:\n  ${found.join('\n  ')}`);
    } },
  };
}
