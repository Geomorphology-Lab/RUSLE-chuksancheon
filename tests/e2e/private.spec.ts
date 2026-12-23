import { expect, test } from '@playwright/test';
import { mapReady, open, PAGES, watch } from './helpers';

const VERSION = { old: 'synthetic_old', new: 'synthetic_new' };

test('an imported contract package drives every page', async ({ page }) => {
  const problems = watch(page);
  // The test package is synthetic, so both banners must be there.
  for (const [route, h] of PAGES) {
    await open(page, route, h); await expect(page.getByTestId('private-banner')).toContainText('PRIVATE RESEARCH DATA'); await expect(page.getByTestId('demo-banner')).toBeVisible(); await page.waitForTimeout(300);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), route).toBeLessThanOrEqual(0); await expect(page.locator('main')).not.toContainText('/data1');
  }
  expect(problems).toEqual([]);
});

test('RUSLE results wait for a version while the indices stay available', async ({ page }) => {
  const problems = watch(page);
  await open(page, '', 'Overview'); await mapReady(page);
  await expect(page.getByTestId('kpi').first()).toContainText('2026-10-15'); await expect(page.getByTestId('kpi').nth(2)).toContainText(/0\.\d{3}/);
  await open(page, 'erosion', 'Soil Erosion');
  await expect(page.getByTestId('method-select')).toHaveValue('all'); await expect(page.getByTestId('matrix')).toHaveCount(0);
  await expect(page.getByTestId('methods')).toContainText('Legacy'); await expect(page.getByTestId('methods')).toContainText('Unresolved'); await expect(page.getByTestId('methods')).toContainText('1.9');
  await page.getByTestId('method-select').selectOption(VERSION.old);
  await expect(page.getByTestId('matrix').getByRole('button')).toHaveCount(9); await expect(page.getByTestId('groups')).toContainText('High');
  await page.getByTestId('method-select').selectOption(VERSION.new);
  // The other version has one R type and its own dates. Its table is not filled with the archived statistics.
  await expect(page.getByTestId('matrix').getByRole('button')).toHaveCount(5); await expect(page.getByTestId('groups')).toHaveCount(0);
  expect(problems).toEqual([]);
});

test('two coefficient versions are compared on one map', async ({ page }) => {
  await open(page, 'erosion', 'Soil Erosion');
  const box = page.getByTestId('version-compare'); await box.scrollIntoViewIfNeeded();
  await expect(box.getByTestId('map')).toHaveCount(2); for (const i of [0, 1]) await expect(box.getByTestId('map').nth(i)).toHaveAttribute('data-ready', 'true');
  await expect(box).toContainText('Synthetic old'); await expect(box).toContainText('Synthetic new');
  const s = box.getByTestId('swipe'), b = (await s.boundingBox())!; await page.mouse.move(b.x + b.width / 2, b.y + 60); await page.mouse.down(); await page.mouse.move(b.x - 120, b.y + 60); await page.mouse.up();
  expect(Number(await s.getAttribute('aria-valuenow'))).toBeLessThan(45);
});

test('quality and series filters change the dates, and an empty scene shows masks only', async ({ page }) => {
  await open(page, 'map', 'Map Explorer'); await mapReady(page);
  const dates = () => page.getByTestId('date-select').locator('option').count(), research = await dates();
  await page.getByTestId('quality-select').selectOption('strict'); expect(await dates()).toBe(research - 1);
  await page.getByTestId('quality-select').selectOption('all'); expect(await dates()).toBe(research + 2);
  await page.getByTestId('date-select').selectOption('2025-06-10');
  await page.getByRole('radio', { name: /^NDVI( none)?$/ }).check(); await expect(page.getByTestId('nearest').first()).toBeVisible();
  await page.getByRole('radio', { name: 'Scene classification (SCL)' }).check(); await expect(page.getByTestId('legend')).toContainText('Cloud');
  await page.getByTestId('series-select').selectOption('s2_early_april_v1'); expect(await dates()).toBe(2);
});

test('a map click reads the GeoTIFF value, and a picture has no value', async ({ page }) => {
  const problems = watch(page);
  await open(page, 'map', 'Map Explorer'); await mapReady(page);
  await page.getByRole('radio', { name: 'NDVI', exact: true }).check();
  const map = page.getByTestId('map').first(), b = (await map.boundingBox())!;
  await map.click({ position: { x: b.width / 2, y: b.height / 2 } });
  await expect(page.getByTestId('pixel-values')).toContainText(/NDVI\s*0\.\d+/); await expect(page.getByTestId('layer-info')).toContainText('(NIR − red) / (NIR + red)');
  await page.getByRole('radio', { name: /^True Color/ }).check(); await expect(page.getByTestId('draw')).toBeDisabled();
  expect(problems).toEqual([]);
});

test('hourly rain loads one year when it is asked for', async ({ page }) => {
  const asked: string[] = []; page.on('request', (r) => { if (r.url().includes('/hourly/')) asked.push(r.url()); });
  await open(page, 'meteorology', 'Meteorology'); await page.waitForTimeout(400); expect(asked).toHaveLength(0);
  await page.getByRole('radio', { name: 'Hour' }).click(); await expect.poll(() => asked.length).toBe(1); expect(asked[0]).toContain('2025');
});

test('works on a phone', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 780 }); const problems = watch(page);
  for (const [route, h] of PAGES) { await open(page, route, h); await page.waitForTimeout(250); expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), route).toBeLessThanOrEqual(0); }
  expect(problems).toEqual([]);
});

test('the dev server does not hand out private files by another path', async ({ request }) => {
  expect((await request.get('private-data/manifest/dataset.json')).status()).toBe(200);
  expect((await request.get('private-data/manifest/dataset.json', { headers: { host: 'evil.example' } })).ok()).toBe(false);
  const abs = `${process.cwd()}/work/e2e/data_private/web_dataset/manifest/dataset.json`;
  for (const u of [`/@fs${abs}`, `/RUSLE-chuksancheon/@fs${abs}`, '/RUSLE-chuksancheon/work/e2e/data_private/web_dataset/manifest/dataset.json']) expect((await (await request.get(u)).text()).includes('Synthetic contract package'), u).toBe(false);
  expect((await request.get(`/RUSLE-chuksancheon/@fs${process.cwd()}/work/e2e/package.tar.gz`)).status()).toBe(403);
});
