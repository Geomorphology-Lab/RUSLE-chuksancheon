import { expect, test } from '@playwright/test';
import { mapReady, open, PAGES, watch } from './helpers';

test('a v1.1 package opens with its primary version on every page', async ({ page }) => {
  const problems = watch(page);
  for (const [route, h] of PAGES) { await open(page, route, h); await page.waitForTimeout(250); expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), route).toBeLessThanOrEqual(0); }
  await open(page, '', 'Overview'); await expect(page.getByTestId('method-select')).toHaveValue('synthetic_new'); await expect(page.getByTestId('kpi').nth(6)).toContainText(/\d+\.\d/); await expect(page.getByTestId('kpi').nth(1)).toContainText('Wildfire Reference Date');
  expect(problems).toEqual([]);
});

test('research results, extensions, roles and analysis sets stay apart', async ({ page }) => {
  const problems = watch(page);
  await open(page, 'erosion', 'Soil Erosion');
  const matrix = page.getByTestId('matrix'); await expect(matrix.getByRole('row')).toHaveCount(7); await expect(matrix).toContainText('Pipeline extension');
  await page.getByRole('radio', { name: /Pipeline extension/ }).click(); await expect(matrix.getByRole('row')).toHaveCount(2); await expect(page.getByTestId('scenario-stats').getByTestId('origin')).toHaveText('Pipeline extension');
  await page.getByRole('radio', { name: /Research results/ }).click(); await expect(matrix).not.toContainText('Pipeline extension');
  const sets = page.getByTestId('analysis-sets').locator('section'); await expect(sets).toHaveCount(2); await expect(sets.nth(0)).toContainText('n = 111'); await expect(sets.nth(1)).toContainText('n = 222');
  for (const role of ['Sensitivity', 'Legacy']) { await page.getByTestId('methods').getByRole('row', { name: new RegExp(role) }).getByRole('button').click(); await expect(matrix.getByRole('button')).toHaveCount(9); await expect(page.getByRole('heading', { name: /Mean soil loss by R/ })).toContainText(role); }
  expect(problems).toEqual([]);
});

test('the primary and the legacy version are compared on one map', async ({ page }) => {
  await open(page, 'erosion', 'Soil Erosion'); const box = page.getByTestId('version-compare'); await box.scrollIntoViewIfNeeded();
  await expect(box).toContainText('Primary'); await expect(box).toContainText('Legacy'); for (const i of [0, 1]) await expect(box.getByTestId('map').nth(i)).toHaveAttribute('data-ready', 'true');
});

test('the layer details name origin, role and quality separately', async ({ page }) => {
  await open(page, 'map', 'Map Explorer'); await mapReady(page);
  await page.getByRole('radio', { name: /RUSLE A, dynamic R/ }).first().check(); const info = page.getByTestId('layer-info').first();
  await expect(info.getByTestId('origin')).toHaveText('Research result, reproduced'); await expect(info.getByTestId('role')).toHaveText('Primary'); await expect(info.getByTestId('quality')).toHaveText('Checks passed');
});
