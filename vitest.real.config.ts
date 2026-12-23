import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

/** Checks against the private dataset. Not part of `npm run check`: it needs data_private/ and Python with rasterio. */
export default defineConfig({
  resolve: { alias: { '@': fileURLToPath(new URL('src', import.meta.url)), '@config': fileURLToPath(new URL('config', import.meta.url)) } },
  test: { environment: 'node', include: ['tests/real/**/*.test.ts'], testTimeout: 120000, hookTimeout: 120000 },
});
