import { expect, test } from '@playwright/test';
import { open, PAGES, watch } from './helpers';

for (const [route, en, ko] of PAGES)
  test(`${en} renders without errors or sideways scrolling`, async ({ page }) => {
    const problems = watch(page);
    await open(page, route, en);
    await expect(page.getByTestId('demo-banner')).toContainText('Demonstration Mode · DEMO DATA Synthetic data for interface demonstration.');
    await page.waitForTimeout(800);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
    await page.getByRole('button', { name: '한국어' }).click();
    await expect(page.getByRole('heading', { level: 1, name: ko })).toBeAttached();
    await expect(page.locator('html')).toHaveAttribute('lang', 'ko'); await expect(page.getByTestId('demo-banner')).toContainText('데모 모드'); await expect(page.getByTestId('demo-banner')).toContainText('화면 시연을 위한 합성 데이터입니다.');
    // Nothing may suggest a live observation or an active update.
    await expect(page.locator('body')).not.toContainText(/실시간|자동 업데이트|PRIVATE/);
    expect(problems).toEqual([]);
  });

test('navigation works from the menu', async ({ page, isMobile }) => {
  await open(page, '', 'Overview');
  if (isMobile) await page.getByRole('button', { name: 'Menu' }).click();
  await page.getByRole('link', { name: 'Soil Erosion' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Soil Erosion' })).toBeVisible();
  if (isMobile) await expect(page.getByRole('link', { name: 'Overview' })).toBeHidden();
});
