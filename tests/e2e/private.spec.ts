import { expect, test } from '@playwright/test';
import { mapReady, open, PAGES, watch } from './helpers';

test('an imported contract package drives every page without UI changes', async ({ page }) => {
  const problems = watch(page);
  for (const [route, h] of PAGES) { await open(page, route, h); await expect(page.getByTestId('private-banner')).toBeVisible(); await page.waitForTimeout(500); }
  await expect(page.getByText('exp(−1.6 · NDVI / (1.1 − NDVI))')).toBeVisible(); // read from the private study configuration
  await open(page, '', 'Overview'); await mapReady(page);
  await expect(page.getByTestId('kpi').first()).toContainText('2026-10-15');
  await open(page, 'erosion', 'Soil Erosion');
  await expect(page.getByTestId('matrix').getByRole('button')).toHaveCount(16);
  await expect(page.getByText('Scenario statistics delivered with the data package')).toBeVisible();
  await open(page, 'map', 'Map Explorer'); await mapReady(page);
  const map = page.getByTestId('map').first(), b = (await map.boundingBox())!;
  await map.click({ position: { x: b.width / 2, y: b.height / 2 } });
  await expect(page.getByTestId('pixel-values')).toContainText('NDVI');
  expect(problems).toEqual([]);
});

test('the dev server does not hand out private files by another path', async ({ request }) => {
  expect((await request.get('private-data/manifest/dataset.json')).status()).toBe(200);
  expect((await request.get('private-data/manifest/dataset.json', { headers: { host: 'evil.example' } })).ok()).toBe(false);
  const abs = `${process.cwd()}/work/e2e/data_private/web_dataset/manifest/dataset.json`;
  for (const u of [`/@fs${abs}`, `/RUSLE-chuksancheon/@fs${abs}`, '/RUSLE-chuksancheon/work/e2e/data_private/web_dataset/manifest/dataset.json']) expect((await (await request.get(u)).text()).includes('Synthetic contract package'), u).toBe(false);
});
