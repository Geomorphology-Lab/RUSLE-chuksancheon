import { defineConfig, devices } from '@playwright/test';

const BASE = '/RUSLE-chuksancheon/';
export default defineConfig({
  testDir: 'tests/e2e', timeout: 60000, fullyParallel: true, workers: process.env.CI ? 2 : 3, reporter: 'list', use: { trace: 'retain-on-failure' },
  projects: [
    { name: 'desktop', testIgnore: /private|v11/, use: { baseURL: `http://localhost:4173${BASE}`, viewport: { width: 1440, height: 900 } } },
    { name: 'mobile', testMatch: /pages/, use: { ...devices['Pixel 7'], viewport: { width: 360, height: 780 }, baseURL: `http://localhost:4173${BASE}` } },
    { name: 'private', testMatch: /private/, use: { baseURL: `http://localhost:5174${BASE}`, viewport: { width: 1440, height: 900 } } },
    { name: 'v11', testMatch: /v11/, use: { baseURL: `http://localhost:5175${BASE}`, viewport: { width: 1440, height: 900 } } },
  ],
  webServer: [
    { command: 'npm run build && npm run preview -- --port 4173 --strictPort', url: `http://localhost:4173${BASE}`, env: { BASE_PATH: BASE }, reuseExistingServer: !process.env.CI, timeout: 120000 },
    // The dev server with a synthetic contract package stands in for the real private dataset.
    { command: 'node tests/unit/makePackage.mjs work/e2e/package.tar.gz work/e2e/data_private/config/study.json && node scripts/data/import.mjs work/e2e/package.tar.gz && npx vite --port 5174 --strictPort --bypass-lock', url: `http://localhost:5174${BASE}`, env: { BASE_PATH: BASE, PRIVATE_DATA_DIR: 'work/e2e/data_private' }, timeout: 60000 },
    { command: 'node tests/unit/makePackage.mjs work/e2e11/package.tar.gz work/e2e11/data_private/config/study.json v1.1 && node scripts/data/import.mjs work/e2e11/package.tar.gz && npx vite --port 5175 --strictPort --bypass-lock', url: `http://localhost:5175${BASE}`, env: { BASE_PATH: BASE, PRIVATE_DATA_DIR: 'work/e2e11/data_private' }, timeout: 60000 },
  ],
});
