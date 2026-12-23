import { copyFileSync, rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { loadEnv, type Plugin } from 'vite';
import { defineConfig } from 'vitest/config';
import { noPrivateInDist, privateData } from './scripts/data/vite-private.mjs';

/** BASE_PATH wins; in GitHub Actions the repository name is used, so a renamed repository still works. */
export function resolveBase(env: Record<string, string | undefined>): string {
  const repo = env.GITHUB_REPOSITORY?.split('/')[1];
  const raw = env.BASE_PATH || (repo ? `/${repo}/` : '/RUSLE-chuksancheon/');
  return `/${raw.replace(/^\/+|\/+$/g, '')}/`.replace('//', '/');
}

function pagesOutput(dataMode: string): Plugin {
  let out = 'dist';
  return {
    name: 'pages-output',
    apply: 'build',
    configResolved: (c) => { out = c.build.outDir; },
    closeBundle() {
      // GitHub Pages serves 404.html for unknown paths; it boots the app, which redirects to the hash route.
      copyFileSync(`${out}/index.html`, `${out}/404.html`);
      if (dataMode === 'production') rmSync(`${out}/data/demo`, { recursive: true, force: true });
    },
  };
}

// Anchored to this folder: a parent folder may be called work, as on GitHub's runners.
const ROOT = fileURLToPath(new URL('.', import.meta.url)).replace(/\\/g, '/').replace(/\/$/, '').replace(/[()[\]{}!*?+@]/g, '\\$&');

export default defineConfig(({ mode, command }) => {
  const env = { ...loadEnv(mode, process.cwd(), ''), ...process.env };
  const dataMode = env.VITE_DATA_MODE ?? 'auto';
  return {
    base: resolveBase(env),
    define: { __DEV_SERVER__: JSON.stringify(command === 'serve') },
    plugins: [react(), tailwindcss(), pagesOutput(dataMode), privateData(), noPrivateInDist()],
    resolve: { alias: { '@config': fileURLToPath(new URL('./config', import.meta.url)), '@': fileURLToPath(new URL('./src', import.meta.url)) } },
    worker: { format: 'es' },
    server: { host: 'localhost', fs: { deny: ['.env', '.env.*', '*.{crt,pem,key}', '**/.git/**', '**/data_private/**', `${ROOT}/work/**`] } },
    build: { target: 'es2022', chunkSizeWarningLimit: 1100 },
    test: { environment: 'node', include: ['tests/unit/**/*.test.ts'] },
  };
});
