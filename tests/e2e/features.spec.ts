import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { mapReady, open, PAGES, watch } from './helpers';

const save = async (page: Page, act: () => Promise<unknown>) => { const [d] = await Promise.all([page.waitForEvent('download'), act()]); return { name: d.suggestedFilename(), body: readFileSync(await d.path()) }; };

test('overview: eight KPIs follow the date, and a chart click changes the map', async ({ page }) => {
  await open(page, '', 'Overview'); await mapReady(page);
  const kpi = page.getByTestId('kpi');
  await expect(kpi).toHaveCount(8);
  await expect(kpi.nth(2)).toContainText(/0\.\d{3}/);
  const before = await kpi.nth(2).innerText();
  await page.getByTestId('date-select').selectOption('2025-04-08');
  await expect(kpi.nth(2)).not.toHaveText(before);
  const chart = page.getByRole('img', { name: /one time axis/ });
  await chart.scrollIntoViewIfNeeded();
  const box = (await chart.boundingBox())!;
  await chart.click({ position: { x: box.width - 60, y: box.height / 2 } });
  await expect(page.getByTestId('date-select')).toHaveValue(/^2026-1/);
});

test('map: layers, date, pixel, polygon, legend filter and exports', async ({ page }) => {
  const problems = watch(page);
  await open(page, 'map', 'Map Explorer'); await mapReady(page);
  await page.getByRole('radio', { name: 'NDMI', exact: true }).check();
  await expect(page.getByTestId('legend')).toContainText('NDMI');
  const map = page.getByTestId('map').first(), box = (await map.boundingBox())!, at = (x: number, y: number) => ({ position: { x: box.width * x, y: box.height * y } });
  await map.click(at(0.5, 0.5));
  await expect(page.getByTestId('pixel-values')).toContainText(/E 64\d,\d{3}/); await expect(page.getByTestId('pixel-values')).toContainText('NDMI');
  await page.getByTestId('draw').click();
  for (const [x, y] of [[0.45, 0.4], [0.6, 0.4], [0.6, 0.6], [0.45, 0.6]]) await map.click(at(x, y));
  await page.getByTestId('draw').click();
  await expect(page.getByTestId('polygon-stats')).toContainText('Mean');
  const csv = await save(page, () => page.getByRole('button', { name: 'Polygon CSV' }).click()), lines = csv.body.toString('utf8').trim().split('\r\n');
  expect(csv.name).toMatch(/^DEMO_ndmi_.*_polygon\.csv$/); expect(lines[0]).toContain('DEMO DATA'); expect(lines.length).toBeGreaterThan(100);
  const png = await save(page, () => page.getByTestId('png').click());
  expect(png.name).toMatch(/^DEMO_ndmi_/); expect(png.body.subarray(1, 4).toString()).toBe('PNG'); expect(png.body.length).toBeGreaterThan(20000);
  await page.getByTestId('date-select').selectOption('2025-04-08');
  expect((await save(page, () => page.getByRole('link', { name: 'GeoTIFF' }).click())).name).toContain('DEMO');
  await page.getByRole('radio', { name: 'FIREMON Burn Severity' }).check();
  await page.getByTestId('legend').getByRole('button', { name: /High severity/ }).last().click();
  await expect(page.getByRole('button', { name: 'Show all' })).toBeVisible();
  expect(problems).toEqual([]);
});

test('map: swipe comparison and playback', async ({ page }) => {
  await open(page, 'map', 'Map Explorer'); await mapReady(page);
  await page.getByTestId('compare').click();
  await expect(page.getByTestId('map')).toHaveCount(2);
  await expect(page.getByTestId('map').nth(1)).toHaveAttribute('data-ready', 'true');
  await expect(page.getByTestId('before-date')).toHaveValue('2025-03-14');
  const s = page.getByTestId('swipe'), b = (await s.boundingBox())!;
  await page.mouse.move(b.x + b.width / 2, b.y + 100); await page.mouse.down(); await page.mouse.move(b.x - 150, b.y + 100); await page.mouse.up();
  expect(Number(await s.getAttribute('aria-valuenow'))).toBeLessThan(45);
  const now = await page.getByTestId('date-select').inputValue();
  await page.getByTestId('play').click();
  await expect(page.getByTestId('date-select')).not.toHaveValue(now); await page.getByTestId('play').click();
});

test('erosion: matrix, conditional label and fixed R', async ({ page }) => {
  await open(page, 'erosion', 'Soil Erosion');
  const cells = page.getByTestId('matrix').getByRole('button');
  await expect(cells).toHaveCount(16); await expect(cells.filter({ hasText: 'conditional' })).toHaveCount(12);
  await cells.nth(1).click();
  await expect(page.getByTestId('scenario-stats')).toContainText('Conditional scenario: rainfall of PRE, cover of POST');
  await page.getByRole('radio', { name: 'Fixed R' }).click();
  await expect(cells).toHaveCount(4); await expect(page.getByTestId('scenario-stats')).toContainText('4,000');
});

test('sites: selection is shared between pages and compared', async ({ page }) => {
  await open(page, 'sites', 'Sampling Sites');
  await page.getByTestId('site-picker').getByRole('button', { name: 'DEMO-7' }).click();
  await expect(page.getByTestId('site-table').getByRole('columnheader', { name: 'DEMO-7' })).toBeVisible();
  await open(page, 'terrain', 'Terrain Analysis'); await open(page, 'sites', 'Sampling Sites');
  await expect(page.getByTestId('site-picker').getByRole('button', { name: 'DEMO-7' })).toHaveAttribute('aria-pressed', 'true');
});

test('terrain: every relation draws with every chart type', async ({ page }) => {
  const problems = watch(page);
  await open(page, 'terrain', 'Terrain Analysis');
  for (const r of ['elevation', 'slope', 'aspect', 'tpi', 'solar', 'forest', 'severity']) {
    await page.getByTestId('relation').selectOption(r);
    for (const b of await page.getByRole('radiogroup', { name: 'Chart' }).getByRole('radio').all()) { await b.click(); await expect(page.locator('main canvas').first()).toBeVisible(); }
  }
  await page.getByRole('radio', { name: 'Sites' }).click();
  await expect(page.locator('main canvas').first()).toBeVisible(); expect(problems).toEqual([]);
});

test('production without approved data says so on every page and never shows demo values', async ({ page }) => {
  const problems = watch(page);
  await open(page, '', 'Overview');
  await page.getByRole('radio', { name: 'Public' }).click();
  await expect(page.getByTestId('demo-banner')).toHaveCount(0); await expect(page.getByText('No approved research data has been connected yet.')).toBeVisible();
  await expect(page.getByTestId('kpi').nth(2)).toContainText('Data unavailable');
  await open(page, 'methods', 'Data & Methods'); await expect(page.getByText('exp(−α · NDVI / (β − NDVI))')).toBeVisible(); await expect(page.getByText('Not public').first()).toBeVisible();
  for (const [route, h] of PAGES) { await open(page, route, h); if (route !== 'methods') await expect(page.getByText('Data unavailable').first()).toBeAttached(); await expect(page.locator('main')).not.toContainText('2026-11-19'); }
  expect(problems).toEqual([]);
});

test('unknown addresses lead to the app', async ({ page }) => {
  await page.goto('#/nothing'); await expect(page.getByRole('heading', { level: 1, name: 'Overview' })).toBeAttached();
  expect((await page.request.get('404.html')).status()).toBe(200);
  expect((await page.request.get('private-data/manifest/dataset.json')).headers()['content-type'] ?? '').not.toContain('json');
});
